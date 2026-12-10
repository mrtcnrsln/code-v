/**
 * CodeV — LDAP / Active Directory Integration
 * 
 * Desteklenen:
 *  - OpenLDAP
 *  - Microsoft Active Directory
 *  - FreeIPA
 *  - Samba 4 AD DC
 *  - Azure AD (LDAP proxy ile)
 * 
 * Kurulum: npm install ldapts
 */

const express = require('express');

// LDAP config şablonu
const DEFAULT_CONFIG = {
  enabled:       false,
  url:           'ldap://localhost:389',    // ldaps:// for SSL
  baseDN:        'dc=company,dc=com',
  bindDN:        'cn=service,dc=company,dc=com',
  bindPassword:  '',
  userFilter:    '(sAMAccountName={{username}})',  // AD: sAMAccountName, OpenLDAP: uid
  // Access and roles by group. Each entry is a group DN
  // (cn=codev-admins,ou=groups,dc=company,dc=com) or just its CN (codev-admins).
  allowedGroups: [],      // empty = every user found under baseDN may sign in
  adminGroups:   [],      // members get the admin role
  groupBaseDN:   '',      // where to look for groups (default: baseDN)
  groupSearch:   'auto',  // auto: search groups when the user has no memberOf | always | never
  nestedGroups:  false,   // Active Directory: include nested groups (LDAP_MATCHING_RULE_IN_CHAIN)
  // Legacy single-value fields, still honoured:
  groupFilter:   '',      // (memberOf=cn=codev-users,...)
  adminGroup:    '',
  displayNameAttr: 'displayName',   // veya 'cn'
  emailAttr:       'mail',
  tlsVerify:     true,
  timeout:       5000,
};

class LDAPProvider {
  constructor(config) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this._client = null;
  }

  async getClient() {
    let LdapClient;
    try {
      const { Client } = require('ldapts');
      LdapClient = Client;
    } catch {
      throw new Error('ldapts paketi kurulu değil. "npm install ldapts" çalıştırın.');
    }

    const client = new LdapClient({
      url:                this.config.url,
      timeout:            this.config.timeout,
      connectTimeout:     this.config.timeout,
      strictDN:           false,
      tlsOptions: this.config.url.startsWith('ldaps') ? {
        rejectUnauthorized: this.config.tlsVerify
      } : undefined,
    });

    await client.bind(this.config.bindDN, this.config.bindPassword);
    return client;
  }

  /**
   * Kullanıcı adı + şifre ile LDAP auth
   * Başarılı → { username, displayName, email, groups, isAdmin }
   * Başarısız → null
   */
  async authenticate(username, password) {
    if (!this.config.enabled) return null;
    // An empty password makes many servers do an "unauthenticated bind" that
    // succeeds for any DN: never let that count as a login.
    if (typeof password !== 'string' || !password.trim() || typeof username !== 'string' || !username.trim()) return null;

    let client;
    try {
      client = await this.getClient();

      // 1. Kullanıcıyı bul
      const filter = this.config.userFilter.replace('{{username}}', escapeLDAP(username));
      const { searchEntries } = await client.search(this.config.baseDN, {
        scope:  'sub',
        filter,
        attributes: [
          'dn',
          this.config.displayNameAttr,
          this.config.emailAttr,
          'memberOf',
          'sAMAccountName',
          'uid',
          'cn',
        ],
      });

      if (searchEntries.length !== 1) {
        return null; // not found, or ambiguous filter: never guess
      }

      const entry = searchEntries[0];
      const userDN = entry.dn;

      // 2. Kullanıcı şifresiyle bind (doğrulama)
      let userClient;
      try {
        const { Client } = require('ldapts');
        userClient = new Client({ url: this.config.url, timeout: this.config.timeout });
        await userClient.bind(userDN, password);
      } catch (bindErr) {
        return null; // Yanlış şifre
      } finally {
        await userClient?.unbind().catch(() => {});
      }

      // 3. Group memberships: memberOf on the user, and/or a group search
      //    (OpenLDAP without the memberOf overlay, posixGroup, AD nested groups).
      let memberOf = entry.memberOf ? [].concat(entry.memberOf).map(String) : [];
      const mode = this.config.groupSearch || 'auto';
      if (mode === 'always' || (mode === 'auto' && !memberOf.length) || this.config.nestedGroups) {
        try { memberOf = [...new Set([...memberOf, ...await this.groupsOf(client, userDN, username)])]; }
        catch (e) { console.error('[LDAP] group search:', e.message); }
      }

      // 4. Access and role
      const { allowed, admin } = this.policy();
      if (allowed.length && !allowed.some(g => matchesGroup(memberOf, g))) return null; // not in an allowed group
      const isAdmin = admin.some(g => matchesGroup(memberOf, g));

      const displayName = entry[this.config.displayNameAttr] || entry.cn || username;
      const email = entry[this.config.emailAttr] || '';

      return {
        username,
        displayName: Array.isArray(displayName) ? displayName[0] : displayName,
        email:       Array.isArray(email) ? email[0] : email,
        groups:      memberOf,
        isAdmin,
        source:      'ldap',
      };

    } catch (e) {
      console.error('[LDAP] Auth error:', e.message);
      return null;
    } finally {
      await client?.unbind().catch(() => {});
    }
  }

  // Allowed/admin group lists from the config (new arrays + legacy fields).
  policy() {
    const list = v => (Array.isArray(v) ? v : String(v || '').split(/[\n;]+/)).map(x => String(x).trim()).filter(Boolean);
    const allowed = list(this.config.allowedGroups);
    const legacy = String(this.config.groupFilter || '').match(/memberOf=([^)]+)\)/i)?.[1];
    if (!allowed.length && legacy) allowed.push(legacy.trim());
    const admin = list(this.config.adminGroups);
    if (this.config.adminGroup) admin.push(String(this.config.adminGroup).trim());
    return { allowed, admin };
  }

  // Group DNs that contain the user (member / uniqueMember / memberUid).
  async groupsOf(client, userDN, username) {
    const base = this.config.groupBaseDN || this.config.baseDN;
    const filter = this.config.nestedGroups
      ? `(member:1.2.840.113556.1.4.1941:=${escapeLDAP(userDN)})`
      : `(|(member=${escapeLDAP(userDN)})(uniqueMember=${escapeLDAP(userDN)})(memberUid=${escapeLDAP(username)}))`;
    const { searchEntries } = await client.search(base, { scope: 'sub', filter, attributes: ['dn'], sizeLimit: 500 });
    return searchEntries.map(e => String(e.dn));
  }

  /**
   * Bağlantı testi
   */
  async testConnection() {
    let client;
    try {
      client = await this.getClient();
      const { searchEntries } = await client.search(this.config.baseDN, {
        scope: 'base', filter: '(objectClass=*)', attributes: ['dn'], sizeLimit: 1
      });
      return { ok: true, message: 'Bağlantı başarılı', entriesFound: searchEntries.length };
    } catch (e) {
      return { ok: false, error: e.message };
    } finally {
      await client?.unbind().catch(() => {});
    }
  }

  /**
   * Kullanıcı arama (admin paneli için)
   */
  async searchUsers(query, limit = 20) {
    let client;
    try {
      client = await this.getClient();
      const filter = `(|(cn=*${escapeLDAP(query)}*)(sAMAccountName=*${escapeLDAP(query)}*)(mail=*${escapeLDAP(query)}*))`;
      const { searchEntries } = await client.search(this.config.baseDN, {
        scope: 'sub', filter, sizeLimit: limit,
        attributes: ['cn', 'sAMAccountName', 'uid', 'mail', 'displayName', 'memberOf'],
      });
      return { ok: true, users: searchEntries.map(e => ({
        dn:          e.dn,
        username:    e.sAMAccountName || e.uid || e.cn,
        displayName: e.displayName || e.cn,
        email:       e.mail || '',
        groups:      e.memberOf ? (Array.isArray(e.memberOf) ? e.memberOf : [e.memberOf]).length : 0,
      }))};
    } catch (e) {
      return { ok: false, error: e.message };
    } finally {
      await client?.unbind().catch(() => {});
    }
  }
}

// Normalised DN for comparison: lower case, no spaces around separators.
function normDN(dn) { return String(dn).toLowerCase().replace(/\s*([,=])\s*/g, '$1').trim(); }
// Is the user (group DNs) in `spec`? spec = full DN, or a CN (exact, not a substring).
function matchesGroup(groupDNs, spec) {
  if (!spec) return false;
  if (spec.includes('=')) { const want = normDN(spec); return groupDNs.some(g => normDN(g) === want); }
  const cn = spec.toLowerCase();
  return groupDNs.some(g => (normDN(g).match(/^cn=([^,]+)/)?.[1] || '') === cn);
}

// LDAP injection önleme
function escapeLDAP(str) {
  return String(str)
    .replace(/\\/g, '\\5c')
    .replace(/\*/g, '\\2a')
    .replace(/\(/g, '\\28')
    .replace(/\)/g, '\\29')
    .replace(/\0/g, '\\00');
}

// OpenLDAP / FreeIPA / Samba presets
const PRESETS = {
  openldap: { userFilter: '(uid={{username}})', displayNameAttr: 'cn',          emailAttr: 'mail' },
  ad:        { userFilter: '(sAMAccountName={{username}})', displayNameAttr: 'displayName', emailAttr: 'mail' },
  freeipa:   { userFilter: '(uid={{username}})', displayNameAttr: 'displayName', emailAttr: 'mail' },
  samba:     { userFilter: '(sAMAccountName={{username}})', displayNameAttr: 'cn', emailAttr: 'mail' },
};

// Singleton provider
let _provider = null;

function getProvider(wsConfig) {
  const cfg = wsConfig.get('ldap') || {};
  if (!_provider || JSON.stringify(cfg) !== _provider._cfgHash) {
    _provider = new LDAPProvider(cfg);
    _provider._cfgHash = JSON.stringify(cfg);
  }
  return _provider;
}

// ── Express routes ─────────────────────────────
module.exports = function(wsConfig, o = {}) {
  const router = express.Router();
  const audit = o.audit || { log() {} };

  // GET /api/ldap/config
  router.get('/config', (req, res) => {
    const cfg = { ...DEFAULT_CONFIG, ...(wsConfig.get('ldap') || {}) };
    cfg.hasBindPassword = !!cfg.bindPassword;
    delete cfg.bindPassword; // Şifreyi gönderme
    res.json({ ok: true, config: cfg, defaults: DEFAULT_CONFIG });
  });

  // POST /api/ldap/config  — save LDAP config (admin only)
  router.post('/config', (req, res) => {
    const current = wsConfig.get('ldap') || {};
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const update = { ...DEFAULT_CONFIG, ...current };
    for (const k of Object.keys(DEFAULT_CONFIG)) if (body[k] !== undefined && k !== 'bindPassword') update[k] = body[k];
    // An empty password field keeps the stored one (it is never sent to the browser).
    if (typeof body.bindPassword === 'string' && body.bindPassword) update.bindPassword = body.bindPassword;
    for (const k of ['allowedGroups', 'adminGroups']) {
      if (!Array.isArray(update[k])) update[k] = String(update[k] || '').split(/[\n;]+/).map(x => x.trim()).filter(Boolean);
    }
    update.enabled = !!update.enabled; update.tlsVerify = update.tlsVerify !== false; update.nestedGroups = !!update.nestedGroups;
    if (!['auto', 'always', 'never'].includes(update.groupSearch)) update.groupSearch = 'auto';
    wsConfig.set('ldap', update);
    audit.log('ldap.config', { user: req.user?.username, enabled: update.enabled, url: update.url });
    _provider = null; // Reset provider
    res.json({ ok: true });
  });

  // POST /api/ldap/test  — bağlantı testi
  router.post('/test', async (req, res) => {
    try {
      const provider = getProvider(wsConfig);
      const result   = await provider.testConnection();
      res.json(result);
    } catch (e) {
      res.json({ ok: false, error: e.message });
    }
  });

  // POST /api/ldap/search  — kullanıcı arama
  router.post('/search', async (req, res) => {
    try {
      const provider = getProvider(wsConfig);
      const result   = await provider.searchUsers(req.body.query || '', req.body.limit || 20);
      res.json(result);
    } catch (e) {
      res.json({ ok: false, error: e.message });
    }
  });

  // POST /api/ldap/verify  — tek kullanıcıyı doğrula (test için)
  router.post('/verify', async (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) return res.status(400).json({ error: 'username and password required' });
    try {
      const provider = getProvider(wsConfig);
      const user     = await provider.authenticate(username, password);
      if (user) res.json({ ok: true, user });
      else      res.json({ ok: false, error: 'Kimlik doğrulama başarısız' });
    } catch (e) {
      res.json({ ok: false, error: e.message });
    }
  });

  return router;
};

module.exports.LDAPProvider  = LDAPProvider;
module.exports.matchesGroup  = matchesGroup;
module.exports.getProvider   = getProvider;
module.exports.DEFAULT_CONFIG = DEFAULT_CONFIG;

module.exports.PRESETS = PRESETS;
