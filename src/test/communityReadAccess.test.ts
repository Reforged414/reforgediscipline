import { describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const token = process.env.COMMUNITY_TEST_TOKEN;
const anonymous = createClient(url, key, { auth: { persistSession: false } });
const member = token ? createClient(url, key, {
  auth: { persistSession: false },
  global: { headers: { Authorization: `Bearer ${token}` } },
}) : null;

describe('Community read access', () => {
  it('rejects anonymous direct forum reads', async () => {
    const { error } = await anonymous.from('forums').select('id');
    expect(error?.code).toBe('42501');
  });
  it('rejects anonymous forum service access', async () => {
    const { error } = await anonymous.rpc('community_get_forums');
    expect(error?.code).toBe('42501');
  });
  it.skipIf(!member)('retains signed-in forum access through the service only', async () => {
    if (!member) throw new Error('Signed-in test session required');
    const direct = await member.from('forums').select('id');
    expect(direct.error?.code).toBe('42501');
    const service = await member.rpc('community_get_forums');
    expect(service.error).toBeNull();
    expect(service.data?.map((forum) => forum.slug)).toEqual([
      'daily-wins', 'gym-fitness', 'milestones', 'staying-strong',
    ]);
  });
  it.skipIf(!member)('denies signed-in access to an unlinked image', async () => {
    if (!member) throw new Error('Signed-in test session required');
    const { data, error } = await member.rpc('community_can_read_image', {
      _path: 'security-regression/nonexistent-unlinked-image.jpeg',
    });
    expect(error).toBeNull();
    expect(data).toBe(false);
  });
});