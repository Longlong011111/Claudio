import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'node:events';

const spawnMock = vi.fn();
vi.mock('node:child_process', () => ({
  spawn: (...args) => spawnMock(...args),
}));

const { generate } = await import('../providers/claude_code.js');

function fakeProc(stdoutStr, exitCode = 0, stderrStr = '') {
  const proc = new EventEmitter();
  proc.stdout = new EventEmitter();
  proc.stderr = new EventEmitter();
  proc.stdin = { write: vi.fn(), end: vi.fn() };
  setImmediate(() => {
    if (stdoutStr) proc.stdout.emit('data', Buffer.from(stdoutStr));
    if (stderrStr) proc.stderr.emit('data', Buffer.from(stderrStr));
    proc.emit('close', exitCode);
  });
  return proc;
}

beforeEach(() => {
  spawnMock.mockReset();
});

describe('claude_code.generate', () => {
  it('spawns claude with -p --output-format json', async () => {
    const inner = JSON.stringify({ say: 'Hey', play: [{ query: 'Runaway Kanye' }], reason: 'vibes', segue: '' });
    const envelope = JSON.stringify({ type: 'result', subtype: 'success', result: inner });
    spawnMock.mockReturnValueOnce(fakeProc(envelope));

    await generate('test prompt');
    expect(spawnMock).toHaveBeenCalledTimes(1);
    const [cmd, args] = spawnMock.mock.calls[0];
    expect(cmd).toBe('claude');
    expect(args).toEqual(expect.arrayContaining(['-p', '--output-format', 'json']));
  });

  it('parses envelope.result as inner JSON', async () => {
    const inner = JSON.stringify({ say: 'Hey', play: [{ query: 'q1' }], reason: 'r', segue: 's' });
    const envelope = JSON.stringify({ type: 'result', subtype: 'success', result: inner });
    spawnMock.mockReturnValueOnce(fakeProc(envelope));

    const out = await generate('prompt');
    expect(out.say).toBe('Hey');
    expect(out.play).toEqual([{ query: 'q1' }]);
    expect(out.reason).toBe('r');
    expect(out.segue).toBe('s');
  });

  it('tolerates markdown-fenced JSON in result', async () => {
    const inner = '```json\n' + JSON.stringify({ say: 'Hi', play: [], reason: '', segue: '' }) + '\n```';
    const envelope = JSON.stringify({ type: 'result', subtype: 'success', result: inner });
    spawnMock.mockReturnValueOnce(fakeProc(envelope));

    const out = await generate('prompt');
    expect(out.say).toBe('Hi');
  });

  it('rejects when claude exits non-zero', async () => {
    spawnMock.mockReturnValueOnce(fakeProc('', 1, 'boom'));
    await expect(generate('prompt')).rejects.toThrow(/exited 1/);
  });

  it('writes prompt to stdin and closes it', async () => {
    const inner = JSON.stringify({ say: 's', play: [], reason: '', segue: '' });
    const envelope = JSON.stringify({ type: 'result', subtype: 'success', result: inner });
    const proc = fakeProc(envelope);
    spawnMock.mockReturnValueOnce(proc);

    await generate('my prompt');
    expect(proc.stdin.write).toHaveBeenCalledWith('my prompt');
    expect(proc.stdin.end).toHaveBeenCalled();
  });
});
