import {BadRequestException, Body, Controller, HttpCode, Inject, Post, Req} from '@nestjs/common';
import type {Request} from 'express';
import {oneOf, optionalText} from '../../common/validation';
import {CurrentActor, DeviceProtocol, RequireStepUp} from '../../platform/platform-auth';
import type {Actor} from '../../platform/platform-auth';
import {AndroidEnrollmentRequest, AndroidMdmService} from './android-mdm.service';
import {PUBSUB_VERIFIER, PushVerifier} from './pubsub-auth';

type PushBody = {message?: {data?: string; attributes?: Record<string, string>; messageId?: string}; subscription?: string};

@Controller('mdm/android')
export class AndroidMdmController {
  constructor(private readonly android: AndroidMdmService, @Inject(PUBSUB_VERIFIER) private readonly verifier: PushVerifier) {}

  @Post('enrollments')
  @RequireStepUp()
  enroll(@CurrentActor() actor: Actor, @Body() body: AndroidEnrollmentRequest) {
    return this.android.createEnrollment(actor, {
      ownership: oneOf(body?.ownership, ['PERSONAL', 'COMPANY'] as const, 'ownership'),
      enrollmentType: oneOf(body?.enrollmentType, ['ANDROID_WORK_PROFILE', 'ANDROID_FULLY_MANAGED'] as const, 'enrollmentType'),
      consentVersion: optionalText(body?.consentVersion, 'consentVersion', 40),
    });
  }

  @Post('enterprise/signup')
  @RequireStepUp()
  signup(@CurrentActor() actor: Actor) {
    return this.android.startEnterpriseSignup(actor);
  }

  @Post('enterprise/complete')
  @RequireStepUp()
  complete(@CurrentActor() actor: Actor, @Body() body: {signupUrlName: string; enterpriseToken: string}) {
    return this.android.completeEnterpriseSignup(actor, {signupUrlName: optionalText(body?.signupUrlName, 'signupUrlName', 200) ?? '', enterpriseToken: optionalText(body?.enterpriseToken, 'enterpriseToken', 500) ?? ''});
  }

  /** Pub/Sub push receiver. Authenticated by Google's OIDC token, not a user session. A 2xx acknowledges the message; an error makes Pub/Sub redeliver. */
  @DeviceProtocol()
  @Post('events')
  @HttpCode(204)
  async events(@Req() req: Request, @Body() body: PushBody) {
    await this.verifier.verify(req.headers.authorization);
    const message = body?.message;
    if (typeof message?.messageId !== 'string' || message.messageId.length < 1 || message.messageId.length > 255 || !message.data) throw new BadRequestException('Malformed push message');
    let data: unknown;
    try {
      data = JSON.parse(Buffer.from(message.data, 'base64').toString('utf8'));
    } catch {
      throw new BadRequestException('Malformed push payload');
    }
    await this.android.handleNotification(message.messageId, message.attributes ?? {}, data);
  }
}
