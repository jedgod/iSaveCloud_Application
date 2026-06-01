#!/usr/bin/env bash
set -e
pnpm --filter @isavecloud/api prisma:generate
