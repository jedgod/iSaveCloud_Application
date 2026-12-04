import {All, BadRequestException, Body, Controller, Get, Header, HttpCode, Param, Post, Query, Req, Res, UnsupportedMediaTypeException} from '@nestjs/common';
import type {Request, Response} from 'express';
import {oneOf, optionalText} from '../../common/validation';
import {CurrentActor, DeviceProtocol, RequireStepUp} from '../../platform/platform-auth';
import type {Actor} from '../../platform/platform-auth';
import {AppleMdmService, EnrollmentRequest} from './apple-mdm.service';

const CHECKIN_TYPE = 'application/x-apple-aspen-mdm-checkin';
const CONNECT_TYPE = 'application/x-apple-aspen-mdm';

function requireTls(req: Request) {
  // Apple devices only speak HTTPS to an MDM server. Behind a TLS-terminating proxy the proxy must forward x-forwarded-proto.
  if (process.env.NODE_ENV === 'production' && !(req.secure || req.headers['x-forwarded-proto'] === 'https')) throw new BadRequestException('HTTPS is required');
}
function requireType(req: Request, expected: string) {
  if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith(expected)) throw new UnsupportedMediaTypeException();
}

/** Apple device protocol: authenticated by the device's signed identity (Mdm-Signature), NOT by a user token. */
@Controller('mdm/apple')
export class AppleProtocolController {
  constructor(private readonly apple: AppleMdmService) {}

  @DeviceProtocol()
  @All('checkin')
  @HttpCode(200)
  async checkin(@Req() req: Request, @Body() body: Buffer, @Res() res: Response) {
    if (!['PUT', 'POST'].includes(req.method)) return res.status(405).end();
    requireTls(req);
    requireType(req, CHECKIN_TYPE);
    await this.apple.checkin(body, req.headers['mdm-signature'] as string | undefined);
    return res.status(200).type(CHECKIN_TYPE).send('');
  }

  @DeviceProtocol()
  @All('connect')
  async connect(@Req() req: Request, @Body() body: Buffer, @Res() res: Response) {
    if (!['PUT', 'POST'].includes(req.method)) return res.status(405).end();
    requireTls(req);
    requireType(req, CONNECT_TYPE);
    const next = await this.apple.connect(body, req.headers['mdm-signature'] as string | undefined);
    return next ? res.status(200).type(CONNECT_TYPE).send(next) : res.status(200).end();
  }

  /** The enrollment profile download. The link is a one-time secret; the response must never be cached. */
  @DeviceProtocol()
  @Get('enroll/:token')
  @Header('Cache-Control', 'no-store')
  async profile(@Param('token') token: string, @Query('maid') managedAppleId: string | undefined, @Req() req: Request, @Res() res: Response) {
    requireTls(req);
    const profile = await this.apple.issueProfile(token, managedAppleId);
    return res.status(200).type('application/x-apple-aspen-config').send(profile);
  }
}

/** Authenticated user API for starting an Apple enrollment. */
@Controller('mdm/enrollments')
export class EnrollmentController {
  constructor(private readonly apple: AppleMdmService) {}

  @Post('apple')
  @RequireStepUp()
  createApple(@CurrentActor() actor: Actor, @Body() body: EnrollmentRequest) {
    // Body is untrusted JSON: enum-typed fields are checked here so a bad value is a 400, never an unhandled database error.
    return this.apple.createEnrollment(actor, {
      platform: oneOf(body?.platform, ['IOS', 'IPADOS'] as const, 'platform'),
      ownership: oneOf(body?.ownership, ['PERSONAL', 'COMPANY'] as const, 'ownership'),
      enrollmentType: oneOf(body?.enrollmentType, ['APPLE_USER_ENROLLMENT', 'APPLE_DEVICE_ENROLLMENT'] as const, 'enrollmentType'),
      consentVersion: optionalText(body?.consentVersion, 'consentVersion', 40),
      managedAppleId: optionalText(body?.managedAppleId, 'managedAppleId', 254),
    });
  }
}
