import {BadRequestException} from '@nestjs/common';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Request bodies are untrusted JSON. A missing or non-string id must never reach a database filter: Prisma treats `undefined` as "no
 * condition" and an object as a filter operator, which would turn "this device" into "any device". Everything is checked here first.
 */
export function uuidOf(value: unknown, field: string): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new BadRequestException(`${field} must be a valid id`);
  return value;
}

export function oneOf<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) throw new BadRequestException(`${field} must be one of: ${allowed.join(', ')}`);
  return value as T;
}

export function optionalText(value: unknown, field: string, max: number): string | undefined {
  if (value == null || value === '') return undefined;
  if (typeof value !== 'string' || value.length > max) throw new BadRequestException(`${field} is not valid`);
  return value;
}

export function plainObject(value: unknown, field: string): Record<string, unknown> | undefined {
  if (value == null) return undefined;
  if (typeof value !== 'object' || Array.isArray(value)) throw new BadRequestException(`${field} must be an object`);
  return value as Record<string, unknown>;
}
