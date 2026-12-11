const test = require('node:test');
const assert = require('node:assert/strict');
const { HEADER_RAHASIA, JALUR, sama } = require('../src/bridge');

test('kontrak: nama header dan jalur tidak berubah diam-diam', () => {
  assert.equal(HEADER_RAHASIA, 'x-bridge-secret');
  assert.deepEqual(JALUR, { status: '/status', kirim: '/kirim', staf: '/_bridge/staf', masuk: '/_bridge/masuk' });
});

test('sama: hanya rahasia yang persis sama yang lolos, apa pun panjangnya', () => {
  assert.equal(sama('rahasia-123', 'rahasia-123'), true);
  assert.equal(sama('rahasia-124', 'rahasia-123'), false);
  assert.equal(sama('', 'rahasia-123'), false);
  assert.equal(sama('rahasia-123-lebih-panjang', 'rahasia-123'), false);
  assert.equal(sama(undefined, 'rahasia-123'), false);
});
