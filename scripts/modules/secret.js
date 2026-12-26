'use strict';

const crypto = require('crypto');
const { parseTagArgs, getNamedString } = require('../utils/tag-args');
const { html } = require('../utils/html');
const { renderMarkdownTagSafe } = require('../utils/markdown-swig');

const SECRET_ALGORITHM = 'AES-256-GCM';
const SECRET_KDF = 'PBKDF2-SHA256';
const SECRET_ITERATIONS = 310000;
const SECRET_SALT_BYTES = 16;
const SECRET_IV_BYTES = 12;
const SECRET_KEY_BYTES = 32;
// The tag renderer runs before Hexo restores highlighted code blocks. Keep the
// rendered content in the page briefly, let Hexo finish its render pipeline,
// then encrypt it in an after_post_render filter (see below).
const SECRET_STAGING_TAG = 'hexo-secret-staging';
const SECRET_STAGING_PATTERN = /<hexo-secret-staging data-token="([0-9a-f]+)">([\s\S]*?)<\/hexo-secret-staging>/g;
const stagedRegions = new Map();

function resolvePassword(parsedArgs) {
  const namedPassword = getNamedString(parsedArgs.named, 'password', '');

  if (namedPassword) {
    return namedPassword;
  }

  return parsedArgs.positional.join(' ');
}

// The Web Crypto API expects the GCM authentication tag right after the
// ciphertext, so both are packed into the same base64 field.
function encryptRegion(plainHtml, password) {
  const salt = crypto.randomBytes(SECRET_SALT_BYTES);
  const iv = crypto.randomBytes(SECRET_IV_BYTES);
  const key = crypto.pbkdf2Sync(
    password,
    salt,
    SECRET_ITERATIONS,
    SECRET_KEY_BYTES,
    'sha256',
  );
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plainHtml, 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  return {
    v: 1,
    alg: SECRET_ALGORITHM,
    kdf: SECRET_KDF,
    iterations: SECRET_ITERATIONS,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    data: encrypted.toString('base64'),
  };
}

function renderSecretBox(payload) {
  // Keep "</script>" and other markup from ending the JSON script block.
  const payloadJson = JSON.stringify(payload).replace(/</g, '\\u003c');

  // Mask a regular text input instead of using type="password", because some
  // mobile keyboards refuse to compose Chinese in password fields.
  return html`
    <div class="secret-box" data-secret-box>
      <div class="secret-box__gate" data-secret-gate>
        <span class="secret-box__badge" aria-hidden="true">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10" width="16" height="10" rx="2.5"></rect><path d="M8 10V7a4 4 0 0 1 8 0v3"></path><circle cx="12" cy="15" r="1.2" fill="currentColor" stroke="none"></circle></svg>
        </span>
        <p class="secret-box__title not-markdown">此处内容已加密</p>
        <p class="secret-box__hint not-markdown">请输入密码后查看隐藏内容</p>
        <form class="secret-box__form" data-secret-form>
          <input class="secret-box__input" data-secret-input type="text" inputmode="text" placeholder="输入密码" aria-label="解锁密码" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" required>
          <button class="secret-box__submit" data-secret-submit type="submit">解锁</button>
        </form>
        <p class="secret-box__error not-markdown" data-secret-error role="alert" aria-live="polite"></p>
        <noscript><p class="secret-box__hint not-markdown">需要启用 JavaScript 才能解锁这部分内容。</p></noscript>
      </div>
      <div class="secret-box__content" data-secret-content tabindex="-1" hidden></div>
      <script type="application/json" data-secret-payload>${payloadJson}</script>
    </div>
  `;
}

async function postSecret(args, content) {
  const parsedArgs = parseTagArgs(args);
  const password = resolvePassword(parsedArgs);

  if (!password) {
    throw new Error(
      '[secret] 缺少密码：{% secret "你的密码" %}...{% endsecret %}',
    );
  }

  const renderedContent = await renderMarkdownTagSafe({
    hexo,
    content,
    postContext: this,
  });

  if (!renderedContent.trim()) {
    throw new Error('[secret] 标签内没有可加密的内容');
  }

  // Do not put the password in the page. The token only maps back to the
  // password inside this build process.
  const token = crypto.randomBytes(12).toString('hex');
  stagedRegions.set(token, { password });

  return `<${SECRET_STAGING_TAG} data-token="${token}">${renderedContent}</${SECRET_STAGING_TAG}>`;
}

function renderSecretAfterPostRender(data) {
  const consumedTokens = new Set();

  const encryptStaged = (source) => source.replace(
    SECRET_STAGING_PATTERN,
    (match, token, renderedContent) => {
      const staged = stagedRegions.get(token);

      if (!staged) {
        throw new Error(`[secret] 找不到密码暂存记录（${token}）`);
      }

      consumedTokens.add(token);
      return renderSecretBox(encryptRegion(renderedContent, staged.password));
    },
  );

  for (const field of ['content', 'more', 'excerpt']) {
    const source = data[field];

    if (typeof source === 'string' && source.includes(`<${SECRET_STAGING_TAG}`)) {
      data[field] = encryptStaged(source);
    }
  }

  for (const token of consumedTokens) {
    stagedRegions.delete(token);
  }

  return data;
}

hexo.extend.tag.register('secret', postSecret, { ends: true, async: true });
// Run after the theme's link/image/table handlers but before whole-post
// encryption (priority 1000), so the rendered HTML is final before encryption.
hexo.extend.filter.register('after_post_render', renderSecretAfterPostRender, 900);
