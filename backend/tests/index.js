'use strict';

// Entry point so that running the test runner against this folder
// (node --test backend/tests/) loads the full suite on Node 24,
// which no longer scans a directory argument for test files.

require('./sla.test.js');
require('./tickets.test.js');
