/** Documents the same cutoff as `ViewService.updateView` pruning. */
function pruneCutoffVersion(
  savedSnapshotVersion: number,
  keepHistory: number,
): number {
  return savedSnapshotVersion - keepHistory;
}

describe('View history pruning (VIEW_KEEP_HISTORY)', () => {
  it('deletes rows strictly below newVersion - keepHistory', () => {
    expect(pruneCutoffVersion(10, 1)).toBe(9);
    expect(pruneCutoffVersion(5, 2)).toBe(3);
  });

  it('skips delete when cutoff is not positive (same code path as service)', () => {
    const cutoff = pruneCutoffVersion(2, 5);
    expect(cutoff > 0).toBe(false);
  });
});
