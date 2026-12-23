/**
 * portrait-policy.js — Role & Lineage Portrait Ownership Policy.
 * Determines whether the signed-in user can:
 *   - 'direct'         : Change any profile portrait directly (Vault Admin or Local Tree Owner)
 *   - 'suggest'        : Suggest a profile portrait via Pull Request (Contributor on themselves or any of their descendants)
 *   - 'needs_identity' : Contributor hasn't linked their own node in the tree yet ("That's Me" or Admin assignment)
 *   - 'view_only'      : Viewer, or Contributor viewing someone outside their own/descendant lineage
 */

/**
 * Returns true when `candidateId` is a direct descendant (child, grandchild, ...) of `ancestorId`.
 * Walks `fams -> children` with a cycle guard so malformed GEDCOM loops never hang.
 */
export function isDescendantOf(tree, ancestorId, candidateId) {
  if (!tree?.individuals || !tree?.families || !ancestorId || !candidateId) return false;
  if (ancestorId === candidateId) return false;

  const visited = new Set([ancestorId]);
  const queue = [ancestorId];
  while (queue.length > 0) {
    const pid = queue.shift();
    const person = tree.individuals.get(pid);
    if (!person) continue;
    for (const fid of person.fams || []) {
      const fam = tree.families.get(fid);
      if (!fam) continue;
      for (const cid of fam.children || []) {
        if (!cid) continue;
        if (cid === candidateId) return true;
        if (!visited.has(cid)) {
          visited.add(cid);
          queue.push(cid);
        }
      }
    }
  }
  return false;
}

/**
 * Resolves the portrait edit/suggestion permission for `targetPersonId`.
 */
export function resolvePortraitPermission(tree, targetPersonId, { role = 'local', selfPersonId = null } = {}) {
  if (!targetPersonId) {
    return { mode: 'view_only', isSelf: false, isDescendant: false, reason: 'No person selected.' };
  }
  const isSelf = Boolean(selfPersonId && selfPersonId === targetPersonId);
  const isDescendant = Boolean(selfPersonId && !isSelf && isDescendantOf(tree, selfPersonId, targetPersonId));

  if (role === 'admin' || role === 'local') {
    return {
      mode: 'direct',
      isSelf,
      isDescendant,
      actionLabel: 'Change Photo',
      lightboxSetLabel: 'Set as Portrait',
      reason: role === 'admin'
        ? 'Vault admins can directly update any profile portrait.'
        : 'Local tree owner can update any profile portrait.',
    };
  }

  if (role === 'demo') {
    return {
      mode: 'view_only',
      isSelf: false,
      isDescendant: false,
      actionLabel: '',
      lightboxSetLabel: '',
      reason: 'The Shire is a read-only public demo. Start or import your own family tree to add portraits!',
    };
  }

  if (role === 'viewer') {
    return {
      mode: 'view_only',
      isSelf,
      isDescendant,
      actionLabel: '',
      lightboxSetLabel: '',
      reason: 'Viewer access is read-only. Ask a vault admin for Contributor access to suggest portraits.',
    };
  }

  // Contributor role: allowed to suggest portraits for themselves & all descendants!
  if (isSelf || isDescendant) {
    return {
      mode: 'suggest',
      isSelf,
      isDescendant,
      actionLabel: 'Suggest Portrait',
      lightboxSetLabel: 'Suggest as Portrait',
      reason: isSelf
        ? 'You can suggest a new profile portrait for yourself (submitted for vault admin approval).'
        : 'You can suggest a new profile portrait for your descendant (submitted for vault admin approval).',
    };
  }

  if (!selfPersonId) {
    return {
      mode: 'needs_identity',
      isSelf: false,
      isDescendant: false,
      actionLabel: 'Link "That’s Me" to Suggest',
      lightboxSetLabel: '',
      reason: 'Click "That’s Me" on your own profile (or ask an admin to link your account) so you can suggest portraits for yourself and your descendants.',
    };
  }

  return {
    mode: 'view_only',
    isSelf: false,
    isDescendant: false,
    actionLabel: '',
    lightboxSetLabel: '',
    reason: 'Profile portrait changes are limited to vault admins, this person, or their parents/ancestors. You can still add memories and gallery photos!',
  };
}
