'use strict';
module.exports = async () => {
  if (globalThis.__SCRATCH__) await globalThis.__SCRATCH__.drop();
};
