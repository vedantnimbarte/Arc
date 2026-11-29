import { describe, expect, it } from 'vitest';
import { sshErrorMessage } from '../ssh/common';

describe('sshErrorMessage', () => {
  it('names the failure in plain words', () => {
    expect(sshErrorMessage('authentication failed: publickey rejected')).toMatch(/didn't accept this key/);
    expect(sshErrorMessage('connect timeout after 15s')).toMatch(/didn't answer in time/);
    expect(
      sshErrorMessage('connect 10.0.0.1:22: No connection could be made because the target machine actively refused it. (os error 10061)'),
    ).toMatch(/refused the connection/);
    expect(sshErrorMessage("host 'web' has no identity configured")).toMatch(/has no key/);
    expect(sshErrorMessage('load identity: load private key at /k (wrong passphrase?)')).toMatch(/unlock the key/);
  });

  it('reads a changed host key as a warning, not a closed port', () => {
    expect(
      sshErrorMessage('HOST KEY CHANGED for h:22 — known_hosts line 3 expects a different key. Refusing to connect.'),
    ).toMatch(/intercepting/);
  });

  it('leaves anything else to friendlyError', () => {
    expect(sshErrorMessage('something odd')).toBeUndefined();
    expect(sshErrorMessage(null)).toBeUndefined();
  });
});
