'use strict';

const { createPrivateKey, createPublicKey, sign, verify } = require('node:crypto');
const { readFileSync } = require('node:fs');

const [operation, publicKeyPath] = process.argv.slice(2);
const input = readFileSync(0);
const publicKey = createPublicKey(readFileSync(publicKeyPath));
if (publicKey.asymmetricKeyType !== 'ec' || publicKey.asymmetricKeyDetails.namedCurve !== 'prime256v1') {
  throw new Error('Expected a P-256 postcard issuer public key.');
}
if (operation === 'sign') {
  const privateKey = createPrivateKey(process.env.POSTCARD_SIGNING_KEY);
  const actual = createPublicKey(privateKey).export({format: 'jwk'});
  const expected = publicKey.export({format: 'jwk'});
  if (actual.crv !== expected.crv || actual.x !== expected.x || actual.y !== expected.y) {
    throw new Error('The postcard signing key does not match the published public key.');
  }
  process.stdout.write(sign('sha256', input, {key: privateKey, dsaEncoding: 'ieee-p1363'}).toString('base64'));
} else if (operation === 'verify') {
  const {payload, signature} = JSON.parse(input);
  const valid = verify('sha256', Buffer.from(payload, 'base64'),
    {key: publicKey, dsaEncoding: 'ieee-p1363'}, Buffer.from(signature, 'base64'));
  process.exitCode = valid ? 0 : 1;
} else {
  throw new Error('Expected sign or verify.');
}
