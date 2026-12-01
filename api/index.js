'use strict';

require('../src/env').loadEnv();
const { appHandler } = require('../src/app-handler');

module.exports = async function handler(req, res) {
  return appHandler(req, res);
};
