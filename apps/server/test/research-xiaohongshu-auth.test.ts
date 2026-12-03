import { afterEach, describe, expect, it } from 'vitest';
import { db } from '../src/db.js';
import {
  deleteXiaohongshuAuth,
  getXiaohongshuAuthStatus,
  getXiaohongshuCookie,
  saveXiaohongshuAuth,
} from '../src/research/xiaohongshu-auth.js';

const USER_ID = 'research-xhs-auth-test-user';

afterEach(() => {
  deleteXiaohongshuAuth(USER_ID);
});

describe('Xiaohongshu credential vault', () => {
  it('encrypts the cookie at rest and never exposes it in status', () => {
    const status = saveXiaohongshuAuth(USER_ID, {
      label: '工作账号',
      cookie: 'a1=public; web_session=secret-session',
    });
    const row = db.prepare('SELECT cookies_enc FROM research_xiaohongshu_auth WHERE user_id = ?')
      .get(USER_ID) as { cookies_enc: string };

    expect(status).toMatchObject({
      connected: true,
      label: '工作账号',
      status: 'saved',
    });
    expect(row.cookies_enc).not.toContain('web_session');
    expect(JSON.stringify(status)).not.toContain('secret-session');
    expect(getXiaohongshuCookie(USER_ID)).toBe('a1=public; web_session=secret-session');
  });

  it('rejects malformed cookies and clears saved connections explicitly', () => {
    expect(() => saveXiaohongshuAuth(USER_ID, {
      cookie: 'not-a-cookie',
    })).toThrow('Cookie 格式不正确');

    saveXiaohongshuAuth(USER_ID, {
      cookie: 'a1=public; web_session=fixture',
    });
    deleteXiaohongshuAuth(USER_ID);

    expect(getXiaohongshuAuthStatus(USER_ID).connected).toBe(false);
    expect(getXiaohongshuCookie(USER_ID)).toBe('');
  });
});
