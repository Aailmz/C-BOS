const test = require('node:test');
const assert = require('node:assert/strict');
const { redamLog } = require('../src/redam_log');

test('isi sesi enkripsi tidak ikut tercetak, log lain tetap', () => {
  const keluar = [];
  const konsol = { info: (...a) => keluar.push(a[0]), warn: (...a) => keluar.push(a[0]) };
  redamLog(konsol);
  const sesi = { currentRatchet: { rootKey: 'rahasia' } };
  konsol.info('Closing session:', sesi);
  konsol.info('Opening session:', sesi);
  konsol.info('Removing old closed session:', sesi);
  konsol.warn('Session already closed', sesi);
  konsol.warn('Koneksi lambat');
  konsol.info('Migrating session to:', 'v1');
  assert.deepEqual(keluar, ['Koneksi lambat', 'Migrating session to:']);
});
