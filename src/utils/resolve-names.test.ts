import { describe, it, expect } from 'vitest';
import { customFieldOptionLabel, resolveCustomFieldNames, resolveUserNames } from './resolve-names.js';

// Minimal client stub — resolve-names only needs `.call(functionName, params)`.
function mockClient(responses: Record<string, unknown>) {
  return { call: async (fn: string) => responses[fn] } as any;
}

describe('resolveCustomFieldNames — writes by NAME, parses wrapped responses', () => {
  const fields = [
    { CustomFieldId: '111', Name: 'Region', Type: 'Text' },
    { CustomFieldId: '222', Name: 'Status', Type: 'Dropdown', Options: ['Open', 'Closed'] },
  ];
  const wrapped = { HasMoreResults: false, Results: fields };

  it('parses the wrapped {Results} response and keys the output by NAME (not CustomFieldId)', async () => {
    const c = mockClient({ GetCustomFields: wrapped });
    const out = await resolveCustomFieldNames(c, { Region: 'West' }, 'Contact');
    expect(out).toEqual({ Region: 'West' }); // by NAME — the only shape v2 actually writes
    expect(out['111']).toBeUndefined(); // NOT by id (the historical bug)
  });

  it('also accepts a bare-array response', async () => {
    const c = mockClient({ GetCustomFields: fields });
    const out = await resolveCustomFieldNames(c, { Region: 'West' }, 'Contact');
    expect(out).toEqual({ Region: 'West' });
  });

  it('validates dropdown values against the field options', async () => {
    const c = mockClient({ GetCustomFields: wrapped });
    await expect(resolveCustomFieldNames(c, { Status: 'Nope' }, 'Contact')).rejects.toThrow(/Invalid value/);
    expect(await resolveCustomFieldNames(c, { Status: 'Open' }, 'Contact')).toEqual({ Status: 'Open' });
  });

  it('lists available fields when a name is unknown (regression: was empty when the response was wrapped)', async () => {
    const c = mockClient({ GetCustomFields: wrapped });
    await expect(resolveCustomFieldNames(c, { Nonexistent: 'x' }, 'Contact')).rejects.toThrow(/Region, Status/);
  });

  it('reads option labels from the {OptionId, Option} objects LACRM v2 returns', async () => {
    const real = { HasMoreResults: false, Results: [
      { CustomFieldId: '333', Name: 'Priority', Type: 'Dropdown', Options: [{ OptionId: '9001', Option: 'High' }, { OptionId: '9002', Option: "Won't fix" }] },
    ] };
    const c = mockClient({ GetCustomFields: real });
    expect(await resolveCustomFieldNames(c, { Priority: "Won't fix" }, 'Contact')).toEqual({ Priority: "Won't fix" });
    await expect(resolveCustomFieldNames(c, { Priority: 'Low' }, 'Contact')).rejects.toThrow('Valid options: High, Won\'t fix');
    await expect(resolveCustomFieldNames(c, { Priority: '9001' }, 'Contact')).rejects.toThrow(/Invalid value/);
  });

  it("asks for the pipeline's own fields: RecordType 'Pipeline' WITH the PipelineId", async () => {
    // LACRM v2 ignores a PipelineId sent alone and returns every field in the account,
    // so a same-named field of another pipeline (or a Text field) was validated instead.
    const seen: unknown[] = [];
    const c = { call: async (_fn: string, params: unknown) => { seen.push(params); return { Results: [
      { CustomFieldId: '444', Name: 'Stage', Type: 'Dropdown', PipelineId: 'P2', Options: [{ OptionId: '1', Option: 'Early' }] },
    ] }; } } as any;
    await resolveCustomFieldNames(c, { Stage: 'Early' }, 'Pipeline', 'P2');
    expect(seen).toEqual([{ RecordType: 'Pipeline', PipelineId: 'P2' }]);
  });

  it('matches the field name case-insensitively and emits the canonical Name', async () => {
    const c = mockClient({ GetCustomFields: wrapped });
    const out = await resolveCustomFieldNames(c, { region: 'West' }, 'Contact');
    expect(out).toEqual({ Region: 'West' });
  });
});

describe('resolveUserNames — hardened parse', () => {
  const users = [
    { UserId: 'U1', FirstName: 'Jane', LastName: 'Doe' },
    { UserId: 'U2', FirstName: 'Bob', LastName: 'Roe' },
  ];
  it('parses a bare-array GetUsers', async () => {
    expect(await resolveUserNames(mockClient({ GetUsers: users }), ['Jane Doe'])).toEqual(['U1']);
  });
  it('also parses a wrapped {Users} response (future-proofing)', async () => {
    expect(await resolveUserNames(mockClient({ GetUsers: { Users: users } }), ['Bob'])).toEqual(['U2']);
  });
});

describe('customFieldOptionLabel', () => {
  it('reads the label from every option shape, never [object Object]', () => {
    expect(customFieldOptionLabel({ OptionId: '1', Option: 'High' })).toBe('High');
    expect(customFieldOptionLabel({ Value: 'Low' })).toBe('Low');
    expect(customFieldOptionLabel({ Name: 'Mid' })).toBe('Mid');
    expect(customFieldOptionLabel('Plain')).toBe('Plain');
    expect(customFieldOptionLabel({ OptionId: '2' })).toBe('');
  });
});
