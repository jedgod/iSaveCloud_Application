'use strict';
// Preloaded into the load-test server process: the API calls dotenv.config({override:true}) on apps/api/.env outside production,
// which would replace the scratch DATABASE_URL with the developer database. Neutralize it so only the harness environment applies.
const dotenv = require(require.resolve('dotenv', {paths: [process.cwd()]}));
dotenv.config = () => ({parsed: {}});
