/**
 * github-client.mjs — Node GitHub REST API client and pull-request commit builder
 * for Family Tree Studio private archives.
 * Uses Node 22 native fetch with no external npm dependencies.
 */

function slugify(s, fallback = 'item') {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 36) || fallback;
}

function cleanId(pid) {
  return String(pid || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '');
}

export function mergeManifestJson(baseManifest = {}, headManifest = {}) {
  const baseFiles = baseManifest?.files || {};
  const headFiles = headManifest?.files || {};
  const mergedFiles = { ...baseFiles };

  const arrayKeys = new Set([
    'patches', 'stories', 'pets', 'works', 'heirlooms', 'dna',
    'relations', 'trips', 'events', 'gallery', 'newPeople', 'photoTags',
    ...Object.keys(headFiles).filter(k => Array.isArray(headFiles[k])),
  ]);

  for (const key of arrayKeys) {
    const a = Array.isArray(baseFiles[key]) ? baseFiles[key] : [];
    const b = Array.isArray(headFiles[key]) ? headFiles[key] : [];
    if (a.length > 0 || b.length > 0 || key in baseFiles || key in headFiles) {
      mergedFiles[key] = Array.from(new Set([...a, ...b]));
    }
  }

  mergedFiles.portraits = {
    ...(baseFiles.portraits || {}),
    ...(headFiles.portraits || {}),
  };
  if (headFiles.gedcom) mergedFiles.gedcom = headFiles.gedcom;
  if (headFiles.favicon) mergedFiles.favicon = headFiles.favicon;
  if (headFiles.portraitBundle && !mergedFiles.portraitBundle) {
    mergedFiles.portraitBundle = headFiles.portraitBundle;
  }

  return {
    ...baseManifest,
    ...headManifest,
    files: mergedFiles,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Pure deterministic converter: turns a user's Draft Basket into individual merge-safe
 * sidecar file commits + a clean human-readable Pull Request summary!
 */
export function buildPrPlanFromDraft(draft = {}, contributor = { name: 'Family Member', email: 'member@example.com' }) {
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const userSlug = slugify(contributor.name || contributor.email.split('@')[0], 'member');
  const branchName = `contrib/${userSlug}-${ts}`;
  const commits = [];
  const summaryRows = [];

  // 1. Individual story sidecars (including optional Voice Oral History audio in media/audio/)
  for (const [pid, list] of Object.entries(draft.stories || {})) {
    if (!Array.isArray(list) || list.length === 0) continue;
    const cid = cleanId(pid);
    const cleanedStories = [];
    for (let i = 0; i < list.length; i++) {
      const { _draft, audioDataUrl, audioUrl, ...rest } = list[i] || {};
      let audioPath = rest.audioPath || '';
      if (audioDataUrl) {
        const am = String(audioDataUrl).match(/^data:audio\/([a-z0-9.+-]+)(?:;[^,]*)?;base64,(.+)$/i);
        if (am) {
          const subtype = am[1].toLowerCase();
          const ext = subtype.includes('mp4') || subtype.includes('m4a') ? 'm4a' : subtype.includes('mpeg') || subtype.includes('mp3') ? 'mp3' : subtype.includes('ogg') ? 'ogg' : 'webm';
          audioPath = `media/audio/${cid}-${ts}-${i + 1}.${ext}`;
          commits.push({
            path: audioPath,
            kind: 'documents',
            contentBase64: am[2],
            message: `audio(${pid}): attach oral history voice recording by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
          });
        }
      }
      cleanedStories.push({ ...rest, ...(audioPath ? { audioPath } : {}) });
    }
    const path = `stories/${cid}-${ts}.json`;
    const payload = { [pid]: cleanedStories };
    commits.push({
      path,
      kind: 'stories',
      contentUtf8: JSON.stringify(payload, null, 2) + '\n',
      message: `story(${pid}): add ${cleanedStories.length} memory/memories by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
    });
    for (const s of cleanedStories) {
      summaryRows.push(`| ${s.audioPath ? 'Voice Story 🎙️' : 'Story'} | \`${pid}\` | **${s.title || 'Memory'}** (${s.date || 'undated'})${s.audioPath ? ` · Audio: \`${s.audioPath}\`` : ''} |`);
    }
  }

  // 2. Individual fact/event & full identity/field patches
  for (const [pid, patch] of Object.entries(draft.patches || {})) {
    const events = Array.isArray(patch?.events) ? patch.events : [];
    const hasPref = typeof patch?.preferredName === 'string' && patch.preferredName.trim().length > 0;
    const nicks = Array.isArray(patch?.nicknames) ? patch.nicknames.map(s => String(s || '').trim()).filter(Boolean) : [];
    const hasIdentityEdits = Boolean(patch?.given !== undefined || patch?.surname !== undefined || patch?.sex || patch?.birth || patch?.death || patch?.isLiving !== undefined || patch?.note);
    if (events.length === 0 && !hasPref && nicks.length === 0 && !hasIdentityEdits) continue;

    const cid = cleanId(pid);
    const path = `patches/${cid}-${ts}.json`;
    const personPatch = {};
    if (patch?.given !== undefined) personPatch.given = String(patch.given).trim();
    if (patch?.surname !== undefined) personPatch.surname = String(patch.surname).trim();
    if (patch?.sex) personPatch.sex = patch.sex;
    if (patch?.birth) personPatch.birth = patch.birth;
    if (patch?.death) personPatch.death = patch.death;
    if (patch?.isLiving !== undefined) personPatch.isLiving = Boolean(patch.isLiving);
    if (patch?.note) personPatch.note = String(patch.note).trim();
    if (hasPref) personPatch.preferredName = patch.preferredName.trim();
    if (nicks.length > 0) personPatch.nicknames = Array.from(new Set(nicks));
    if (events.length > 0) personPatch.events = events;
    const payload = { [pid]: personPatch };

    const msgParts = [];
    if (hasIdentityEdits) msgParts.push('edit profile vitals');
    if (hasPref || nicks.length > 0) msgParts.push('update preferred name / nickname');
    if (events.length > 0) msgParts.push(`add ${events.length} life event(s)`);
    commits.push({
      path,
      kind: 'patches',
      contentUtf8: JSON.stringify(payload, null, 2) + '\n',
      message: `patch(${pid}): ${msgParts.join(' & ')} by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
    });
    if (hasIdentityEdits) {
      summaryRows.push(`| Profile Edit ✏️ | \`${pid}\` | Updated identity/vitals (${Object.keys(personPatch).join(', ')}) |`);
    }
    if (hasPref || nicks.length > 0) {
      const desc = [
        hasPref ? `Goes by **${personPatch.preferredName}**` : '',
        nicks.length > 0 ? `AKA: ${personPatch.nicknames.join(', ')}` : '',
      ].filter(Boolean).join(' · ');
      summaryRows.push(`| Preferred Name | \`${pid}\` | ${desc} |`);
    }
    for (const ev of events) {
      summaryRows.push(`| Fact / Event | \`${pid}\` | ${ev.label || ev.tag}: ${ev.value || ''} ${ev.date || ''} ${ev.place || ''} |`);
    }
  }

  // 2b. Newly added people & families from Unified Add Person modal
  const newPeople = Array.isArray(draft.newPeople) ? draft.newPeople : [];
  const newFamilies = Array.isArray(draft.newFamilies) ? draft.newFamilies : [];
  if (newPeople.length > 0 || newFamilies.length > 0) {
    const path = `patches/new-people-${ts}.json`;
    commits.push({
      path,
      kind: 'newPeople',
      contentUtf8: JSON.stringify({ newPeople, newFamilies }, null, 2) + '\n',
      message: `people: add ${newPeople.length} new family member(s) by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
    });
    for (const np of newPeople) {
      summaryRows.push(`| New Person ➕ | \`${np.id}\` | **${[np.given, np.surname].filter(Boolean).join(' ')}** (${np.relation?.type || 'linked'}) |`);
    }
  }

  // 2c. Photo Face-Tags sidecar
  const photoTags = draft.photoTags && typeof draft.photoTags === 'object' ? draft.photoTags : {};
  const tagEntries = Object.entries(photoTags).filter(([, list]) => Array.isArray(list) && list.length > 0);
  if (tagEntries.length > 0) {
    const path = `patches/photo-tags-${ts}.json`;
    commits.push({
      path,
      kind: 'photoTags',
      contentUtf8: JSON.stringify(Object.fromEntries(tagEntries), null, 2) + '\n',
      message: `media: add photo face tags (${tagEntries.length} photo(s)) by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
    });
    for (const [mKey, list] of tagEntries) {
      summaryRows.push(`| Photo Tags 🏷️ | — | Tagged ${list.map(t => t.label || t.personId).join(', ')} on \`${mKey.slice(-28)}\` |`);
    }
  }

  // 3. Family pets (with optional pet photo stored in media/pets/)
  const pets = Array.isArray(draft.pets) ? draft.pets : [];
  if (pets.length > 0) {
    const path = `pets/pets-${ts}.json`;
    const cleaned = [];
    for (let i = 0; i < pets.length; i++) {
      const { _draft, photoDataUrl, photoUrl, ...rest } = pets[i] || {};
      let photoPath = rest.photoPath || '';
      if (photoDataUrl) {
        const pm = String(photoDataUrl).match(/^data:image\/(\w+);base64,(.+)$/);
        if (pm) {
          const ext = pm[1] === 'png' ? 'png' : 'jpg';
          const pSlug = slugify(rest.name || `pet-${i + 1}`, `pet-${i + 1}`);
          photoPath = `media/pets/${pSlug}-${ts}.${ext}`;
          commits.push({
            path: photoPath,
            kind: 'documents',
            contentBase64: pm[2],
            message: `media(pet): add photo for ${rest.name || 'family pet'} by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
          });
        }
      }
      cleaned.push({ ...rest, ...(photoPath ? { photoPath } : {}) });
    }
    commits.push({
      path,
      kind: 'pets',
      contentUtf8: JSON.stringify(cleaned, null, 2) + '\n',
      message: `pets: add ${pets.length} family pet(s) by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
    });
    for (const pt of cleaned) {
      summaryRows.push(`| Family Pet 🐾 | \`${(pt.owners || []).join(', ')}\` | **${pt.name}** (${pt.species || 'Pet'})${pt.photoPath ? ` · Photo: \`${pt.photoPath}\`` : ''} |`);
    }
  }

  // 4. Portraits (base64 JPEG/PNG data-URLs stored cleanly in media/portraits/)
  const portraitPaths = {};
  for (const [pid, dataUrl] of Object.entries(draft.portraits || {})) {
    const m = String(dataUrl || '').match(/^data:image\/(\w+);base64,(.+)$/);
    if (!m) continue;
    const ext = m[1] === 'png' ? 'png' : 'jpg';
    const path = `media/portraits/${cleanId(pid)}.${ext}`;
    portraitPaths[pid] = path;
    commits.push({
      path,
      kind: 'portraits',
      contentBase64: m[2],
      message: `media(${pid}): update portrait photo by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
    });
    summaryRows.push(`| Portrait | \`${pid}\` | Updated portrait (\`${path}\`) |`);
  }

  // 5. Saved Animated Trips (trips/*.json sidecars)
  const trips = Array.isArray(draft.trips) ? draft.trips : [];
  for (const trip of trips) {
    const tSlug = slugify(trip.title || trip.id, 'trip');
    const path = `trips/${tSlug}-${ts}.json`;
    commits.push({
      path,
      kind: 'trips',
      contentUtf8: JSON.stringify(trip, null, 2) + '\n',
      message: `trip: add "${trip.title || 'Family Trip'}" (${(trip.stops || []).length} stops) by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
    });
    summaryRows.push(`| Animated Trip 🗺️ | — | **${trip.title || 'Family Trip'}** (${(trip.stops || []).length} stops) |`);
  }

  // 6. Works, Publications, Citations & Awards (with optional PDF/image copy stored in media/documents/)
  for (const [pid, list] of Object.entries(draft.works || {})) {
    if (!Array.isArray(list) || list.length === 0) continue;
    const cid = cleanId(pid);
    const cleanedItems = [];
    for (let i = 0; i < list.length; i++) {
      const raw = list[i];
      if (!raw || !raw.title) continue;
      const { _draft, documentDataUrl, documentUrl, ...rest } = raw;
      let docPath = rest.documentPath || '';
      if (documentDataUrl) {
        const dm = String(documentDataUrl).match(/^data:([a-z0-9.+\/-]+);base64,(.+)$/i);
        if (dm) {
          const mime = dm[1].toLowerCase();
          const ext = mime.includes('pdf') ? 'pdf' : mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : mime.includes('svg') ? 'svg' : 'jpg';
          const dSlug = slugify(rest.title, `doc-${i + 1}`);
          docPath = `media/documents/${cid}-${dSlug}-${ts}.${ext}`;
          commits.push({
            path: docPath,
            kind: 'documents',
            contentBase64: dm[2],
            message: `doc(${pid}): store copy of "${rest.title}" by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
          });
        }
      }
      const item = {
        ...rest,
        ...(docPath ? { documentPath: docPath } : {}),
      };
      cleanedItems.push(item);
      summaryRows.push(`| ${item.kind || 'Publication / Award'} | \`${pid}\` | **${item.title}**${item.year ? ` (${item.year})` : ''}${docPath ? ` · Copy: \`${docPath}\`` : ''} |`);
    }
    if (cleanedItems.length > 0) {
      const path = `works/${cid}-${ts}.json`;
      commits.push({
        path,
        kind: 'works',
        contentUtf8: JSON.stringify({ [pid]: cleanedItems }, null, 2) + '\n',
        message: `works(${pid}): add ${cleanedItems.length} publication/award entry by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
      });
    }
  }

  // 7. Reconciled Ancestry master GEDCOM replacement (optional Admin sync PR)
  if (draft.reconciledGedcom && typeof draft.reconciledGedcom === 'string') {
    commits.push({
      path: 'tree.ged',
      kind: 'gedcom',
      contentUtf8: draft.reconciledGedcom,
      message: `sync: update master tree.ged from reconciled Ancestry export by ${contributor.name}\n\nCo-authored-by: ${contributor.name} <${contributor.email}>`,
    });
    summaryRows.push(`| GEDCOM Sync 🔄 | All | Updated master \`tree.ged\` while preserving all family sidecars |`);
  }

  const prTitle = `Family contribution from ${contributor.name} (${commits.length} update${commits.length === 1 ? '' : 's'})`;
  const prBody = [
    `Submitted from **Family Tree Studio** by **${contributor.name}** (\`${contributor.email}\`).`,
    '',
    '| Type | Person | Summary |',
    '| :--- | :--- | :--- |',
    ...summaryRows,
    '',
    '_Every incremental change was committed separately for transparent review. Merge to publish to the family archive._',
  ].join('\n');

  return { branchName, commits, portraitPaths, prTitle, prBody };
}

export function createGitHubClient({ token, apiBase = 'https://api.github.com', fetcher = fetch } = {}) {
  const rawCache = new Map();
  let rawCacheBytes = 0;
  const RAW_CACHE_TTL_MS = 60_000;
  const RAW_CACHE_MAX_ENTRIES = 150;
  const RAW_CACHE_MAX_BYTES = 28 * 1024 * 1024;

  const invalidateCacheForRepo = (repo) => {
    const prefix = `${repo}::`;
    for (const [k, v] of rawCache.entries()) {
      if (k.startsWith(prefix)) {
        rawCacheBytes -= v.buffer.length;
        rawCache.delete(k);
      }
    }
  };

  const headers = (extra = {}) => ({
    Accept: 'application/vnd.github+json',
    'User-Agent': 'family-tree-studio-bridge/3.0',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  });

  async function ghJson(path, opts = {}) {
    const res = await fetcher(`${apiBase}${path}`, {
      ...opts,
      headers: headers(opts.headers),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      const err = new Error(`GitHub API ${res.status}: ${text.slice(0, 240)}`);
      err.status = res.status;
      throw err;
    }
    return res.status === 204 ? null : res.json();
  }

  const inferMimeTypeFromPath = (filePath, upstream = '') => {
    const ext = String(filePath || '').toLowerCase().split('?')[0].split('.').pop();
    const byExt = {
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
      webm: 'audio/webm',
      m4a: 'audio/mp4',
      mp3: 'audio/mpeg',
      ogg: 'audio/ogg',
      wav: 'audio/wav',
      gif: 'image/gif',
      svg: 'image/svg+xml',
      pdf: 'application/pdf',
      json: 'application/json; charset=utf-8',
      ged: 'text/plain; charset=utf-8',
      gedcom: 'text/plain; charset=utf-8',
      txt: 'text/plain; charset=utf-8',
      md: 'text/markdown; charset=utf-8',
      csv: 'text/csv; charset=utf-8',
    };
    if (byExt[ext]) return byExt[ext];
    const cleanUpstream = String(upstream || '').trim();
    if (cleanUpstream && !cleanUpstream.toLowerCase().includes('vnd.github')) {
      return cleanUpstream;
    }
    return 'application/octet-stream';
  };

  return {
    hasToken: Boolean(token),
    async getRawFile(repo, filePath, ref = 'main') {
      const cacheKey = `${repo}::${ref}::${filePath}`;
      const hit = rawCache.get(cacheKey);
      if (hit && Date.now() < hit.expiresAt) {
        rawCache.delete(cacheKey);
        rawCache.set(cacheKey, hit);
        return { buffer: hit.buffer, contentType: hit.contentType };
      }

      const encoded = filePath.split('/').map(encodeURIComponent).join('/');
      const res = await fetcher(`${apiBase}/repos/${repo}/contents/${encoded}?ref=${encodeURIComponent(ref)}`, {
        headers: headers({ Accept: 'application/vnd.github.raw+json' }),
      });
      if (!res.ok) {
        const err = new Error(`File not found: ${filePath}`);
        err.status = res.status;
        throw err;
      }
      const result = {
        buffer: Buffer.from(await res.arrayBuffer()),
        contentType: inferMimeTypeFromPath(filePath, res.headers.get('content-type')),
      };
      if (result.buffer.length <= 14 * 1024 * 1024) {
        if (hit) {
          rawCacheBytes -= hit.buffer.length;
          rawCache.delete(cacheKey);
        }
        while (rawCache.size >= RAW_CACHE_MAX_ENTRIES || rawCacheBytes + result.buffer.length > RAW_CACHE_MAX_BYTES) {
          const oldestKey = rawCache.keys().next().value;
          if (!oldestKey) break;
          rawCacheBytes -= rawCache.get(oldestKey).buffer.length;
          rawCache.delete(oldestKey);
        }
        rawCache.set(cacheKey, { ...result, expiresAt: Date.now() + RAW_CACHE_TTL_MS });
        rawCacheBytes += result.buffer.length;
      }
      return result;
    },

    async getFileSha(repo, filePath, ref = 'main') {
      const encoded = filePath.split('/').map(encodeURIComponent).join('/');
      try {
        const data = await ghJson(`/repos/${repo}/contents/${encoded}?ref=${encodeURIComponent(ref)}`);
        return data?.sha || null;
      } catch (e) {
        if (e.status === 404) return null;
        throw e;
      }
    },

    async getBranchSha(repo, branch = 'main') {
      const data = await ghJson(`/repos/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
      return data.object.sha;
    },

    async createBranch(repo, branchName, fromSha) {
      return ghJson(`/repos/${repo}/git/refs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref: `refs/heads/${branchName}`, sha: fromSha }),
      });
    },

    async putFile(repo, branchName, filePath, { contentUtf8, contentBase64, message }) {
      const encoded = filePath.split('/').map(encodeURIComponent).join('/');
      const sha = await this.getFileSha(repo, filePath, branchName);
      const b64 = contentBase64 || Buffer.from(contentUtf8 || '', 'utf8').toString('base64');
      const out = await ghJson(`/repos/${repo}/contents/${encoded}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message,
          content: b64,
          branch: branchName,
          ...(sha ? { sha } : {}),
        }),
      });
      invalidateCacheForRepo(repo);
      return out;
    },

    async openPullRequest(repo, { title, body, head, base = 'main' }) {
      return ghJson(`/repos/${repo}/pulls`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, body, head, base }),
      });
    },

    async listPullRequests(repo, state = 'open') {
      const prs = await ghJson(`/repos/${repo}/pulls?state=${encodeURIComponent(state)}&per_page=30`);
      return prs.map(pr => ({
        number: pr.number,
        title: pr.title,
        body: pr.body || '',
        state: pr.state,
        url: pr.html_url,
        branch: pr.head?.ref || '',
        createdAt: pr.created_at,
      }));
    },

    async getPullRequest(repo, prNumber) {
      return ghJson(`/repos/${repo}/pulls/${prNumber}`);
    },

    async mergePullRequest(repo, prNumber, commitTitle = '') {
      const doMerge = () => ghJson(`/repos/${repo}/pulls/${prNumber}/merge`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ merge_method: 'squash', ...(commitTitle ? { commit_title: commitTitle } : {}) }),
      });

      try {
        const out = await doMerge();
        invalidateCacheForRepo(repo);
        return out;
      } catch (err) {
        if (err?.status !== 405 && err?.status !== 409) throw err;
        // Concurrent PR conflict (most commonly tree.manifest.json): auto-union main + PR branch manifests and retry once!
        const pr = await this.getPullRequest(repo, prNumber);
        const headBranch = pr?.head?.ref;
        const baseBranch = pr?.base?.ref || 'main';
        if (!headBranch) throw err;

        const [baseMfRaw, headMfRaw] = await Promise.all([
          this.getRawFile(repo, 'tree.manifest.json', baseBranch),
          this.getRawFile(repo, 'tree.manifest.json', headBranch),
        ]);
        const merged = mergeManifestJson(
          JSON.parse(baseMfRaw.buffer.toString('utf8')),
          JSON.parse(headMfRaw.buffer.toString('utf8')),
        );
        await this.putFile(repo, headBranch, 'tree.manifest.json', {
          contentUtf8: JSON.stringify(merged, null, 2) + '\n',
          message: `manifest: auto-resolve concurrent tree.manifest.json merge for PR #${prNumber}`,
        });
        const retried = await doMerge();
        invalidateCacheForRepo(repo);
        return { ...retried, autoReconciledManifest: true };
      }
    },

    async closePullRequest(repo, prNumber) {
      return ghJson(`/repos/${repo}/pulls/${prNumber}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: 'closed' }),
      });
    },

    async createIssue(repo, { title, body, labels = [] }) {
      return ghJson(`/repos/${repo}/issues`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: String(title || 'Family Tree Studio Feedback').slice(0, 220),
          body: String(body || ''),
          ...(Array.isArray(labels) && labels.length > 0 ? { labels } : {}),
        }),
      });
    },

    async getCapabilities() {
      if (!token) return { hasToken: false, ownerLogin: '', avatarUrl: '', orgs: [], canCreateRepo: false };
      try {
        const res = await fetcher(`${apiBase}/user`, { headers: headers() });
        if (!res.ok) return { hasToken: true, ownerLogin: '', avatarUrl: '', orgs: [], canCreateRepo: false };
        const scopes = String(res.headers.get('x-oauth-scopes') || '').toLowerCase();
        const user = await res.json().catch(() => ({}));
        const scopeList = scopes.split(',').map(s => s.trim()).filter(Boolean);
        const hasClassicRepo = scopeList.includes('repo');
        let orgs = [];
        try {
          const orgRes = await fetcher(`${apiBase}/user/orgs?per_page=50`, { headers: headers() });
          if (orgRes.ok) {
            const orgData = await orgRes.json().catch(() => []);
            if (Array.isArray(orgData)) orgs = orgData.map(o => o?.login).filter(Boolean);
          }
        } catch {}
        return {
          hasToken: true,
          ownerLogin: user?.login || '',
          ownerName: user?.name || user?.login || '',
          avatarUrl: user?.avatar_url || '',
          orgs,
          canCreateRepo: hasClassicRepo || scopes === '',
          tokenKind: scopes ? 'classic' : 'fine_grained',
        };
      } catch {
        return { hasToken: true, ownerLogin: '', avatarUrl: '', orgs: [], canCreateRepo: false };
      }
    },

    async createPrivateRepo({ name, description = '', organization = '' }) {
      const cleanName = String(name || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 64);
      if (!cleanName) throw new Error('Valid repository name required');
      const endpoint = organization
        ? `/orgs/${encodeURIComponent(organization)}/repos`
        : '/user/repos';
      const data = await ghJson(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanName,
          description: description || 'Private family archive managed with Family Tree Studio',
          private: true,
          auto_init: true,
        }),
      });
      return {
        fullName: data.full_name,
        htmlUrl: data.html_url,
        defaultBranch: data.default_branch || 'main',
      };
    },
  };
}
