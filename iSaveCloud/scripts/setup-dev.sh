#!/usr/bin/env bash
set -e
pnpm install
pnpm docker:up
pnpm db:generate
