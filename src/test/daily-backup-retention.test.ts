import { describe, expect, it } from 'vitest';
import { fortalezaBackupFirstKeptDate } from '@/lib/daily-backup-retention';

describe('retenção das cópias diárias em Fortaleza', () => {
  it('preserva hoje e os seis dias anteriores', () => {
    expect(fortalezaBackupFirstKeptDate(new Date('2026-12-23T15:00:00Z'))).toBe('2026-12-17');
  });

  it('vira a data somente à meia-noite de Fortaleza', () => {
    expect(fortalezaBackupFirstKeptDate(new Date('2026-12-24T02:59:59Z'))).toBe('2026-12-17');
    expect(fortalezaBackupFirstKeptDate(new Date('2026-12-24T03:00:00Z'))).toBe('2026-12-18');
  });
});
