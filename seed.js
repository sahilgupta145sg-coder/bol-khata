// Demo data: a small Indore kirana with 8 regular customers and two weeks of udhaar.
'use strict';

// Demo phone numbers must never reach a real stranger on WhatsApp (security audit L7).
// - DEMO_PHONE (Render env, kept out of git): every demo customer with a phone uses the founder's own number.
// - Tests keep the fixed sample numbers they assert on.
// - Otherwise: numbers starting with 5, which no Indian mobile uses, so WhatsApp finds nobody.
function demoPhone(sample, i) {
  if (!sample) return null;
  const own = String(process.env.DEMO_PHONE || '').replace(/\D/g, '').slice(-10);
  if (own.length === 10) return own;
  if (process.env.NODE_ENV === 'test') return sample;
  return '555000' + String(1001 + i).slice(-4);
}

function seedDemo(now) {
  now = now || Date.now();
  const customers = [
    { id: 'c_rakesh', display_name: 'Rakesh Sharma', english_name: 'Rakesh Sharma', aliases: ['Bunty'], phone: '9826012345', language: 'hi' },
    { id: 'c_mohan', display_name: 'Mohan Sharma', english_name: 'Mohan Sharma', aliases: [], phone: '9425098765', language: 'hi' },
    { id: 'c_pinky', display_name: 'Pinky', english_name: 'Pinky', aliases: ['Pinky didi'], phone: null, language: 'hi' },
    { id: 'c_abdul', display_name: 'Abdul Bhai', english_name: 'Abdul Rehman', aliases: ['Abdul'], phone: '9893011223', language: 'hi' },
    { id: 'c_sunita', display_name: 'सुनीता देवी', english_name: 'Sunita Devi', aliases: ['Sunita aunty'], phone: '7000123456', language: 'hi' },
    { id: 'c_verma', display_name: 'Verma ji', english_name: 'Anil Verma', aliases: [], phone: '9009988776', language: 'hi' },
    { id: 'c_lakshmi', display_name: 'Lakshmi Iyer', english_name: 'Lakshmi Iyer', aliases: ['Lakshmi amma'], phone: '9840011122', language: 'ta' },
    { id: 'c_joshi', display_name: 'Joshi Kaka', english_name: 'Prakash Joshi', aliases: ['Kaka'], phone: null, language: 'mr' }
  ].map((c, i) => Object.assign({ receipts_on: false, created_at: new Date(now - 20 * 86400000).toISOString() }, c, { phone: demoPhone(c.phone, i) }))
    .map((c) => Object.assign({ phone_source: c.phone ? 'contact' : null }, c));

  // [daysAgo, hour, customer, intent, amount, items, spoken]
  const rows = [
    [16, 19, 'c_sunita', 'credit', 420, [['2', 'kilo', 'atta'], ['1', '', 'tel']], 'सुनीता जी, दो किलो आटा, एक तेल, 420 उधार'],
    [14, 18, 'c_rakesh', 'credit', 340, [['2', 'kilo', 'cheeni'], ['1', '', 'tel']], 'Sharma ji, do kilo cheeni, ek tel, 340 udhaar'],
    [14, 20, 'c_abdul', 'credit', 180, [['1', 'packet', 'chai']], 'Abdul bhai ek packet chai, 180 likho'],
    [13, 9, 'c_pinky', 'credit', 60, [['2', '', 'maggi']], 'Pinky 2 Maggi 60 udhaar'],
    [12, 19, 'c_verma', 'credit', 950, [['5', 'kilo', 'chawal']], 'Verma ji paanch kilo chawal, saadhe nau sau udhaar'],
    [18, 21, 'c_mohan', 'credit', 230, [], 'Mohan Sharma 230 udhaar'],
    [11, 18, 'c_lakshmi', 'credit', 275, [['1', 'kilo', 'dal']], 'Lakshmi amma ek kilo dal 275'],
    [10, 10, 'c_rakesh', 'payment', 200, [], 'Sharma ji ne 200 diye'],
    [10, 19, 'c_joshi', 'credit', 150, [], 'Joshi kaka dedh sau udhaar'],
    [9, 19, 'c_abdul', 'credit', 260, [['1', '', 'sabun'], ['2', '', 'biscuit']], 'Abdul bhai sabun, do biscuit, 260'],
    [9, 20, 'c_sunita', 'payment', 420, [], 'Sunita ji ne 420 jama kiye'],
    [8, 18, 'c_pinky', 'credit', 90, [['3', '', 'parle g']], 'Pinky teen Parle-G 90 udhaar'],
    [8, 20, 'c_verma', 'payment', 500, [], 'Verma ji ne paanch sau diye'],
    [7, 19, 'c_rakesh', 'credit', 475, [['1', 'litre', 'ghee']], 'Sharma ji ek litre ghee, paune paanch sau udhaar'],
    [7, 21, 'c_mohan', 'credit', 120, [], 'Mohan Sharma 120 likho'],
    [6, 11, 'c_lakshmi', 'payment', 275, [], 'Lakshmi amma 275 paid'],
    [6, 19, 'c_abdul', 'credit', 350, [['1', 'kilo', 'chai']], 'Abdul bhai saadhe teen sau udhaar'],
    [5, 18, 'c_joshi', 'credit', 210, [], 'Joshi kaka 210 udhaar'],
    [5, 20, 'c_sunita', 'credit', 310, [['1', 'packet', 'doodh']], 'सुनीता जी 310 उधार'],
    [4, 19, 'c_pinky', 'payment', 100, [], 'Pinky ne 100 diye'],
    [4, 20, 'c_verma', 'credit', 640, [], 'Verma ji 640 udhaar'],
    [3, 18, 'c_rakesh', 'credit', 160, [['2', '', 'bread']], 'Bunty do bread 160 udhaar'],
    [3, 21, 'c_abdul', 'payment', 400, [], 'Abdul bhai ne chaar sau diye'],
    [2, 19, 'c_mohan', 'credit', 250, [], 'Mohan Sharma dhai sau udhaar'],
    [2, 20, 'c_lakshmi', 'credit', 330, [['1', 'kilo', 'rava']], 'Lakshmi amma 330 udhaar'],
    [1, 18, 'c_joshi', 'payment', 150, [], 'Joshi kaka ne dedh sau diye'],
    [1, 19, 'c_pinky', 'credit', 45, [], 'Pinky 45 udhaar'],
    [1, 20, 'c_sunita', 'credit', 220, [], 'सुनीता जी 220 उधार'],
    [0, 9, 'c_verma', 'credit', 180, [['1', 'packet', 'chai']], 'Verma ji ek packet chai 180'],
    [0, 10, 'c_rakesh', 'payment', 300, [], 'Sharma ji ne teen sau diye']
  ];
  const entries = rows.map((r, i) => {
    // demo times are evening shop hours in India (IST), whatever the server's timezone
    const IST = 330 * 60000;
    const ist = new Date(now + IST - r[0] * 86400000);
    let d = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate(), r[1], (i * 7) % 60) - IST);
    if (r[0] === 0 || d.getTime() > now) d = new Date(now - (rows.length - i) * 60000);
    return {
      id: 'e_seed' + String(i).padStart(2, '0'), client_id: null, customer_id: r[2], intent: r[3], amount: r[4],
      items: r[5].map(([q, u, n]) => ({ qty: Number(q), unit: u, name: n })), transcript: r[6], audio_id: null,
      confidence: 0.95, status: 'saved', created_at: d.toISOString()
    };
  });
  return {
    shop: { name: 'Gupta Kirana Store', owner_name: 'Ramesh Gupta', language: 'hi', upi_id: 'guptakirana@upi', demo: true },
    customers, entries
  };
}

module.exports = { seedDemo };
