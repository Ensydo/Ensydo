import { describe, expect, it } from 'vitest';
import {
  isGithub,
  latestReleaseFile,
  repoFile,
  releaseFile,
  REPO,
  repoApi,
} from '@ensydo/kernel/forge';

describe('forge', () => {
  it('points at the GitHub repo', () => {
    expect(REPO).toBe('https://github.com/Ensydo/Ensydo');
  });

  it('spells release files, files on main and the API as GitHub does', () => {
    expect(releaseFile('extension', 'x.zip', REPO)).toBe(
      'https://github.com/Ensydo/Ensydo/releases/download/extension/x.zip',
    );
    expect(latestReleaseFile('ensydo.mjs', REPO)).toBe(
      'https://github.com/Ensydo/Ensydo/releases/latest/download/ensydo.mjs',
    );
    expect(repoApi(REPO)).toBe('https://api.github.com/repos/Ensydo/Ensydo');
    expect(repoApi('https://github.com/o/r.git/')).toBe('https://api.github.com/repos/o/r');
    expect(repoFile('docs/', { repo: REPO })).toBe(
      'https://github.com/Ensydo/Ensydo/blob/main/docs/',
    );
    expect(repoFile('apps/site/', { edit: true, repo: REPO })).toBe(
      'https://github.com/Ensydo/Ensydo/edit/main/apps/site/',
    );
  });

  it('tells GitHub repos from others', () => {
    expect(isGithub('https://GitHub.com/a/b')).toBe(true);
    expect(isGithub('https://github.com.evil.example/a/b')).toBe(false);
    expect(isGithub(new URL('https://code.example/a/b'))).toBe(false);
  });
});
