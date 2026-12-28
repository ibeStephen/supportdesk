'use strict';

// Entry point so `node --test tests/` and `npm test` load the full suite.
// All tests are pure-logic: no database and no installed packages required.

require('./sla.test.js');
require('./tickets.test.js');
require('./assignment.test.js');
require('./chatbot.test.js');
require('./webhook.test.js');
require('./rbac.test.js');
require('./engine.test.js');
