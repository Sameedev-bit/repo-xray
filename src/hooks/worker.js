'use strict';
const { workerData, parentPort } = require('node:worker_threads');
require('./inspect').runWorker(workerData, result => parentPort.postMessage(result));
