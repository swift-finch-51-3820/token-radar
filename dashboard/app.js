// Token Radar dashboard: board, detail and live views over window.RADAR (data.js).
// No network: every byte renders from the dataset the entry program wrote.
(function () {
  var R = window.RADAR;
  if (!R) {
    document.getElementById('rows').innerHTML = '<tr><td colspan="9" class="empty">No radar data loaded.</td></tr>';
    return;
  }

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  };
  var money = function (v) {
    if (v == null) return '—';
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
    if (v >= 1e3) return '$' + (v / 1e3).toFixed(0) + 'K';
    return '$' + v;
  };
  var pct = function (v) {
    if (v == null) return '—';
    var cls = v > 0 ? 'pos' : v < 0 ? 'neg' : '';
    return '<span class="' + cls + '">' + (v > 0 ? '+' : '') + v.toFixed(1) + '%</span>';
  };
  var age = function (d) {
    if (d == null) return '—';
    if (d < 30) return d + 'd';
    if (d < 365) return Math.round(d / 30) + 'mo';
    return (d / 365).toFixed(1) + 'y';
  };

  var state = { view: 'board', q: '', cat: '', chain: '', watch: false, sort: 'rank', detail: null };

  // ---- stats ---------------------------------------------------------------
  var top = R.rows[0];
  $('stats').innerHTML =
    '<span class="chip">Snapshot <b>' + esc(R.as_of) + '</b></span>' +
    '<span class="chip"><b>' + R.rows.length + '</b> ranked</span>' +
    '<span class="chip"><b>' + R.watchlist_size + '</b> watchlist</span>' +
    '<span class="chip"><b>' + R.early_size + '</b> early finds</span>' +
    '<span class="chip"><b>' + R.pre_token_scanned + '</b> pre-token scanned</span>' +
    '<span class="chip hot">Top: <b>' + esc(top ? top.name : '—') + ' · ' + money(top ? top.implied_value_usd : null) + '</b></span>';
  $('asof').textContent = R.as_of;

  // ---- filter options --------------------------------------------------------
  var cats = {}, chains = {};
  R.rows.forEach(function (r) {
    if (r.category) cats[r.category] = 1;
    r.chains.forEach(function (c) { chains[c] = 1; });
  });
  Object.keys(cats).sort().forEach(function (c) {
    $('cat').appendChild(new Option(c, c));
  });
  Object.keys(chains).sort().forEach(function (c) {
    $('chain').appendChild(new Option(c, c));
  });

  // ---- board -----------------------------------------------------------------
  function filtered() {
    var q = state.q.trim().toLowerCase();
    var rows = R.rows.filter(function (r) {
      if (state.watch && !isWatch(r)) return false;
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (q && (r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0)) return false;
      return true;
    });
    var by = {
      rank: function (a, b) { return a.rank - b.rank; },
      implied: function (a, b) { return b.implied_value_usd - a.implied_value_usd; },
      tvl: function (a, b) { return b.tvl_usd - a.tvl_usd; },
      growth: function (a, b) { return (b.change_7d == null ? -1e9 : b.change_7d) - (a.change_7d == null ? -1e9 : a.change_7d); },
      age: function (a, b) { return (b.age_days == null ? -1 : b.age_days) - (a.age_days == null ? -1 : a.age_days); },
      score: function (a, b) { return b.radar_score - a.radar_score; },
    }[state.sort] || function (a, b) { return a.rank - b.rank; };
    return rows.slice().sort(by);
  }
  // The watchlist is the snapshot's own list; rows carry it by membership.
  var watchSet = {};
  function isWatch(r) { return watchSet[r.slug] === 1; }

  function renderBoard() {
    var rows = filtered();
    $('count').textContent = rows.length + ' of ' + R.rows.length + ' rows';
    if (rows.length === 0) {
      $('rows').innerHTML = '<tr><td colspan="9" class="empty">No protocols match these filters.</td></tr>';
      return;
    }
    $('rows').innerHTML = rows.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '"' + (isWatch(r) ? ' class="watch"' : '') + '>' +
        '<td class="num">' + r.rank + '</td>' +
        '<td><span class="name">' + esc(r.name) + '</span>' +
        (isWatch(r) ? '<span class="badge">WATCHLIST</span>' : '') +
        '<span class="slug">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td>' + esc(r.chains.slice(0, 3).join(', ')) + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num">' + pct(r.change_7d) + '</td>' +
        '<td class="num">' + age(r.age_days) + '</td>' +
        '<td class="num"><span class="scorebar"><i style="width:' + r.radar_score + '%"></i></span>' + r.radar_score + '</td>' +
        '<td class="num implied">' + money(r.implied_value_usd) + '</td></tr>';
    }).join('');
  }

  // ---- detail ----------------------------------------------------------------
  function renderDetail() {
    var r = null;
    for (var i = 0; i < R.rows.length; i++) if (R.rows[i].slug === state.detail) { r = R.rows[i]; break; }
    if (!r) { showView('board'); return; }
    var anchorNote = r.anchor_fallback
      ? 'global median across all tokenized protocols (category has too few to anchor on)'
      : 'median mcap / TVL of ' + r.anchor_sample + ' tokenized ' + esc(r.category || '') + ' protocols';
    $('detail').innerHTML =
      '<h2>' + esc(r.name) + (isWatch(r) ? '<span class="badge">WATCHLIST</span>' : '') + '</h2>' +
      '<p class="sub">Rank #' + r.rank + ' · ' + esc(r.slug) + ' · ' + esc(r.category || 'uncategorised') + ' · ' + esc(r.chains.slice(0, 5).join(', ') + (r.chains.length > 5 ? ' +' + (r.chains.length - 5) + ' more' : '')) + '</p>' +
      '<dl class="kv">' +
      '<div><dt>Implied value</dt><dd>' + money(r.implied_value_usd) + '</dd></div>' +
      '<div><dt>Radar score</dt><dd>' + r.radar_score + ' / 100</dd></div>' +
      '<div><dt>TVL</dt><dd>' + money(r.tvl_usd) + '</dd></div>' +
      '<div><dt>7-day change</dt><dd>' + (r.change_7d == null ? '—' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(2) + '%') + '</dd></div>' +
      '<div><dt>Age without token</dt><dd>' + age(r.age_days) + '<small>tracked since ' + esc(r.listed_at || 'unknown') + '</small></dd></div>' +
      '<div><dt>Anchor multiple</dt><dd>' + r.anchor_multiple.toFixed(2) + '×<small>' + anchorNote + '</small></dd></div>' +
      '</dl>' +
      '<div class="modelBox"><strong>How #' + r.rank + ' is valued:</strong> ' +
      money(r.tvl_usd) + ' TVL &times; <code>' + r.anchor_multiple.toFixed(2) + '</code> anchor &times; ' +
      '<code>' + r.growth_multiplier.toFixed(2) + '</code> growth &times; <code>' + r.maturity_multiplier.toFixed(2) +
      '</code> maturity = <strong>' + money(r.implied_value_usd) + '</strong>. ' +
      'The protocol records no token — no market cap, no CoinGecko id, no symbol — so the board ranks it as pre-token.</div>' +
      '<h3>Farm plan — 7 steps</h3>' +
      '<ol class="steps">' + r.farm_steps.map(function (s) {
        var m = s.match(/^(.*?) Cost: (.*?) Time: (.*?)\.?$/);
        if (!m) return '<li>' + esc(s) + '</li>';
        return '<li>' + esc(m[1]) + '<br><span class="meta">Cost: ' + esc(m[2]) + ' · Time: ' + esc(m[3]) + '</span></li>';
      }).join('') + '</ol>';
  }

  // ---- live ------------------------------------------------------------------
  function renderLive() {
    $('liveRows').innerHTML = R.live.map(function (r, i) {
      return '<tr><td class="num">' + (i + 1) + '</td>' +
        '<td><span class="name">' + esc(r.name) + '</span><span class="slug">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td>' + esc(r.chains.slice(0, 3).join(', ')) + '</td>' +
        '<td class="num">' + money(r.tvl_usd) + '</td>' +
        '<td class="num implied">' + money(r.mcap_usd) + '</td>' +
        '<td class="num">' + pct(r.change_7d) + '</td></tr>';
    }).join('');
  }

  // ---- views -------------------------------------------------------------------
  function showView(v) {
    state.view = v;
    var tabs = document.querySelectorAll('#tabs .tab');
    for (var i = 0; i < tabs.length; i++) tabs[i].classList.toggle('active', tabs[i].getAttribute('data-view') === v);
    $('boardView').hidden = v !== 'board';
    $('detailView').hidden = v !== 'detail';
    $('liveView').hidden = v !== 'live';
    $('methodView').hidden = v !== 'method';
    $('controls').style.display = v === 'board' ? 'flex' : 'none';
    if (v === 'board') renderBoard();
    if (v === 'detail') renderDetail();
    if (v === 'live') renderLive();
    window.scrollTo(0, 0);
  }

  document.querySelectorAll('#tabs .tab').forEach(function (t) {
    t.addEventListener('click', function () { showView(t.getAttribute('data-view')); });
  });
  $('backBtn').addEventListener('click', function () { showView('board'); });
  $('rows').addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (!tr) return;
    state.detail = tr.getAttribute('data-slug');
    showView('detail');
  });
  $('q').addEventListener('input', function () { state.q = $('q').value; renderBoard(); });
  $('cat').addEventListener('change', function () { state.cat = $('cat').value; renderBoard(); });
  $('chain').addEventListener('change', function () { state.chain = $('chain').value; renderBoard(); });
  $('watch').addEventListener('change', function () { state.watch = $('watch').checked; renderBoard(); });
  $('sort').addEventListener('change', function () { state.sort = $('sort').value; renderBoard(); });

  // The watchlist slugs come from the board itself: rows flagged by the
  // program are the watchlist; rebuild the set from the data file.
  (R.watchlist || []).forEach(function (s) { watchSet[s] = 1; });

  // ---- screenshot states (?shot=board|detail|filtered) -------------------------
  var params = new URLSearchParams(window.location.search);
  var shot = params.get('shot');
  if (shot === 'detail') {
    state.detail = params.get('slug') || (R.rows[0] && R.rows[0].slug);
    showView('detail');
  } else if (shot === 'filtered') {
    state.cat = params.get('category') || 'Lending';
    state.watch = params.get('watch') === '1';
    $('cat').value = state.cat;
    $('watch').checked = state.watch;
    showView('board');
  } else {
    showView('board');
  }
})();
