import { describe, expect, it } from 'vitest';
import {
  configHostInput,
  passwordNeeded,
  planConfigImport,
  samePath,
  sshErrorMessage,
} from '../ssh/common';
import type { SshConfigHost, SshHost } from '../../lib/tauri';

const host = { id: 'h1', jump_host_id: 'j1' } as const;

describe('sign-in errors', () => {
  it('names password and agent failures', () => {
    expect(sshErrorMessage('authentication failed: password rejected')).toMatch(/that password/);
    expect(sshErrorMessage('jump host: authentication failed: password rejected')).toMatch(/that password/);
    expect(sshErrorMessage('password required: h1')).toMatch(/Enter it/);
    expect(sshErrorMessage('No SSH agent is running')).toMatch(/No SSH agent/);
    expect(sshErrorMessage('The agent has no keys that this server accepts')).toMatch(/ssh-add/);
  });

  it('finds which host the password is for', () => {
    expect(passwordNeeded('password required: j1', host)).toEqual({ hostId: 'j1', rejected: false });
    expect(passwordNeeded('authentication failed: password rejected', host)).toEqual({
      hostId: 'h1',
      rejected: true,
    });
    expect(passwordNeeded('jump host: authentication failed: password rejected', host)).toEqual({
      hostId: 'j1',
      rejected: true,
    });
    expect(passwordNeeded('authentication failed: publickey rejected', host)).toBeNull();
    expect(passwordNeeded(null, host)).toBeNull();
  });
});

describe('SSH config import', () => {
  const entry = (alias: string, extra: Partial<SshConfigHost> = {}): SshConfigHost => ({
    alias,
    host_name: `${alias}.example`,
    user: 'me',
    port: 22,
    identity_file: null,
    proxy_jump: null,
    ...extra,
  });

  it('marks aliases that are already saved', () => {
    const saved = [{ name: 'web' }] as SshHost[];
    const rows = planConfigImport([entry('web'), entry('db')], saved);
    expect(rows.map((r) => [r.entry.alias, r.alreadyAdded])).toEqual([
      ['web', true],
      ['db', false],
    ]);
  });

  it('signs in with the key file when there is one, else the agent', () => {
    expect(configHostInput(entry('a', { identity_file: '/k' }), 'key1', null).auth).toBe('key');
    const agent = configHostInput(entry('b'), null, 'j1');
    expect(agent).toMatchObject({ auth: 'agent', host: 'b.example', jump_host_id: 'j1', name: 'b' });
  });

  it('compares key paths loosely', () => {
    expect(samePath('C:\\Users\\Me\\.ssh\\id', 'c:/users/me/.ssh/id')).toBe(true);
    expect(samePath('/a/id', '/a/id2')).toBe(false);
  });
});
