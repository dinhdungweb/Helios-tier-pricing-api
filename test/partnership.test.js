const test = require('node:test');
const assert = require('node:assert/strict');

process.env.ALLOWED_ORIGINS = 'https://helios.vn';
process.env.RESEND_API_KEY = 're_test';
process.env.PARTNERSHIP_FROM_EMAIL = 'HELIOS <partnership@helios.vn>';
process.env.SHOPIFY_SHOP = 'helios-test.myshopify.com';
process.env.SHOPIFY_ACCESS_TOKEN = 'shpat_test';

const handler = require('../api/partnership');

test('sends to the recipient read from the published Partnership section', async () => {
  const originalFetch = global.fetch;
  let sentPayload;
  global.fetch = async (url, options) => {
    if (String(url).includes('myshopify.com')) {
      return shopifyThemeResponse('marketing@helios.vn');
    }
    sentPayload = JSON.parse(options.body);
    return { ok: true, status: 200, text: async () => '' };
  };

  try {
    const response = createResponse();
    await handler(createRequest({
      recipient_email: 'marketing@helios.vn',
      section_id: 'template--23112006828253__partnership_contact_form_Fiyrqp'
    }), response);

    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body, { success: true });
    assert.deepEqual(sentPayload.to, ['marketing@helios.vn']);
    assert.equal(sentPayload.reply_to, 'partner@example.com');
    assert.match(
      sentPayload.text,
      /Thời gian Việt Nam: \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2} \(GMT\+7\)/
    );
    assert.doesNotMatch(sentPayload.text, /Thời gian UTC:/);
  } finally {
    global.fetch = originalFetch;
  }
});

test('ignores a forged recipient and uses the published section value', async () => {
  const originalFetch = global.fetch;
  let sentPayload;
  global.fetch = async (url, options) => {
    if (String(url).includes('myshopify.com')) {
      return shopifyThemeResponse('partnership@helios.vn');
    }
    sentPayload = JSON.parse(options.body);
    return { ok: true, status: 200, text: async () => '' };
  };

  try {
    const response = createResponse();
    await handler(createRequest({ recipient_email: 'attacker@example.com' }), response);

    assert.equal(response.statusCode, 200);
    assert.deepEqual(sentPayload.to, ['partnership@helios.vn']);
  } finally {
    global.fetch = originalFetch;
  }
});

const proposal = {
  template_file: 'templates/page.co-hoi-hop-tac.json',
  section_id: 'template--123__main',
  email: 'creator@example.org',
  name: 'Lan Nguyen',
  phone: '+84 123456789',
  country: 'France',
  collaboration_kind: 'content',
  collaboration_type: 'Sáng tạo nội dung',
  profile: 'https://example.org/lan',
  idea: 'Quay phim về nghề bạc',
  timeline: 'Tháng 2',
  question: 'Bạn sử dụng kênh nào?',
  answer: 'YouTube',
  arrival: '2027-02-01',
  departure: '2027-02-10',
  page_url: 'https://helios.vn/pages/co-hoi-hop-tac-voi-helios'
};

test('collaboration uses the published recipient and includes all active fields in the email', async t => {
  const emails = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    if (url.includes('myshopify.com')) {
      assert.equal(JSON.parse(options.body).variables.filename, proposal.template_file);
      return shopifyThemeResponse('team@example.org', 'main', 'collaboration', proposal.template_file);
    }
    assert.equal(url, 'https://api.resend.com/emails');
    emails.push(JSON.parse(options.body));
    return { ok: true };
  });

  const kinds = ['content', 'music', 'loan', 'product', 'event', 'travel'];
  for (const [index, kind] of kinds.entries()) {
    const req = createRequest();
    req.headers['x-forwarded-for'] = '198.51.100.' + (index + 1);
    req.body = { ...proposal, collaboration_kind: kind, recipient_email: 'other@example.org' };
    const res = createResponse();
    await handler(req, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.ok(emails[index].text.includes(proposal.arrival), kind);
    assert.ok(emails[index].text.includes(proposal.departure), kind);
  }
  assert.equal(emails.length, kinds.length);
  const email = emails[0];
  assert.deepEqual(email.to, ['team@example.org']);
  assert.equal(email.reply_to, proposal.email);
  assert.match(email.subject, /Cơ hội hợp tác HELIOS/);
  for (const key of ['name', 'email', 'phone', 'country', 'collaboration_type', 'profile', 'idea',
    'timeline', 'question', 'answer', 'arrival', 'departure', 'page_url']) {
    assert.ok(email.text.includes(proposal[key]), key);
  }
  assert.doesNotMatch(email.text, /12–24/);
  const domestic = createRequest();
  domestic.body = { ...proposal, country: 'Vietnam' };
  const res = createResponse();
  await handler(domestic, res);
  assert.equal(res.statusCode, 200);
  assert.equal(emails.length, kinds.length + 1);
  assert.ok(!emails.at(-1).text.includes(proposal.arrival));
  assert.ok(!emails.at(-1).text.includes(proposal.departure));
});

test('invalid or automated proposals never reach the mail provider', async t => {
  const network = t.mock.method(global, 'fetch', async () => { throw new Error('Unexpected request'); });
  for (const [changes, status] of [
    [{ phone: ' ' }, 400], [{ idea: '' }, 400], [{ email: 'invalid' }, 400],
    [{ departure: '2027-01-02' }, 400], [{ company_website: 'bot' }, 200]
  ]) {
    const req = createRequest();
    req.body = { ...proposal, ...changes };
    const res = createResponse();
    await handler(req, res);
    assert.equal(res.statusCode, status);
  }
  assert.equal(network.mock.callCount(), 0);
});

function createRequest(overrides = {}) {
  return {
    method: 'POST',
    headers: {
      origin: 'https://helios.vn',
      'x-forwarded-for': `203.0.113.${Math.floor(Math.random() * 200) + 1}`
    },
    body: {
      email: 'partner@example.com',
      reason: 'Phù hợp với định hướng thương hiệu.',
      goal: 'Mở rộng hệ thống phân phối.',
      expected_support: 'Nội dung và đào tạo.',
      document_links: 'https://example.com/deck',
      page_url: 'https://helios.vn/pages/partnership',
      section_id: 'partnership_contact_form_Fiyrqp',
      template_file: 'templates/page.helios-partnership.json',
      ...overrides
    }
  };
}

function shopifyThemeResponse(recipientEmail, key = 'partnership_contact_form_Fiyrqp',
  type = 'partnership-contact-form', filename = 'templates/page.helios-partnership.json') {
  const template = {
    sections: {
      [key]: {
        type,
        settings: { recipient_email: recipientEmail }
      }
    }
  };
  return {
    ok: true,
    status: 200,
    json: async () => ({
      data: {
        themes: {
          nodes: [{
            files: {
              nodes: [{
                filename,
                body: { content: JSON.stringify(template) }
              }],
              userErrors: []
            }
          }]
        }
      }
    })
  };
}

function createResponse() {
  return {
    headers: {},
    statusCode: 200,
    body: undefined,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    end() {
      return this;
    }
  };
}
