// Voice commands (language, shop name, UPI ID, help, customer count) must work,
// and must never swallow a real entry or question.
const test = require('node:test');
const assert = require('node:assert');
const P = require('../public/parser.js');

const SHOULD = [
  ['English mein baat karo', { cmd: 'set_language', language: 'en' }],
  ['Hindi mein bolo', { cmd: 'set_language', language: 'hi' }],
  ['switch to Hindi', { cmd: 'set_language', language: 'hi' }],
  ['change language to English', { cmd: 'set_language', language: 'en' }],
  ['हिंदी में बात करो', { cmd: 'set_language', language: 'hi' }],
  ['भाषा हिंदी करो', { cmd: 'set_language', language: 'hi' }],
  ['Marathi mein bolo', { cmd: 'set_language', language: 'mr' }],
  ['Dukaan ka naam Sharma General Store rakho', { cmd: 'set_shop_name', name: 'Sharma General Store' }],
  ['change shop name to Sharma Store', { cmd: 'set_shop_name', name: 'Sharma Store' }],
  ['UPI ID sharma store at the rate upi hai', { cmd: 'set_upi', upi: 'sharmastore@upi', valid: true }],
  ['UPI ID sharmastore@okaxis', { cmd: 'set_upi', upi: 'sharmastore@okaxis', valid: true }],
  ['madad', { cmd: 'help' }],
  ['kya kar sakte ho', { cmd: 'help' }],
  ['how do I use this', { cmd: 'help' }],
  ['kitne grahak hain', { cmd: 'customer_count' }],
  ['how many customers do I have', { cmd: 'customer_count' }]
];
const NEVER = [
  'वर्मा जी ने यूपीआई से 500 भेजे।', 'Verma ji ne UPI se 500 bheje', 'Pinky english 50 udhaar', 'Verma ji ne 500 diye',
  'Rakesh Sharma 350 udhaar', 'Abdul bhai ka kitna baaki hai', 'Sharma ji 340 udhaar likh do', 'Verma ji ne do sau diye',
  'Khushi paid me 500 rupees and owes 500 more.', 'Verma ji ko yaad dilao', 'aaj ka hisaab'
];

test('voice commands are recognised', () => {
  for (const [text, want] of SHOULD) assert.deepStrictEqual(P.parseCommand(text), want, text);
});
test('entries, payments and questions are never taken as commands', () => {
  for (const text of NEVER) assert.strictEqual(P.parseCommand(text), null, text);
});
