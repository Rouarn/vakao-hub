/**
 * 应用详情页 /app/<appKey>
 *
 * 数据全部来自分发服务：
 * - /catalog?platform=…&arch=universal   → 应用资料、截帧、当前各平台产物（与首页同一接口）
 * - /catalog/<appKey>/releases?limit=2   → 最近两个公开版本的更新说明（新增的只读接口）
 *
 * 路由是静态的：Nginx try_files 把 /app/<appKey> 交给 app.html，这里读 location.pathname。
 */
(function () {
  'use strict';

  var PLATFORMS = ['darwin', 'win32', 'android', 'linux'];
  var LABELS = { darwin: 'macOS', win32: 'Windows', android: 'Android', linux: 'Linux' };
  var CATEGORY_LABELS = { desktop: '桌面工具', mobile: '移动应用', android: 'Android', tool: '工具', game: '游戏' };
  var STORE_THEME = 'vakao_hub_theme';
  var DEVICE_KEY = 'vakao_hub_device';
  var palette = ['#5fbedc', '#f0995f', '#a27fc2', '#eddf55'];

  var params = new URLSearchParams(location.search);
  var apiBase = resolveApi();
  var appKey = readAppKey();
  var root = document.getElementById('app-root');
  var apiLabel = document.getElementById('api-label');

  var state = {
    status: 'loading',
    app: null,
    history: null,
    message: '',
  };

  var lastError = '';
  var gallery = null;
  var slides = [];
  var lightbox = null;
  var lightboxIndex = 0;
  var reported = {};

  /* ---------- 基础工具 ---------- */
  function resolveApi() {
    var override = params.get('api');
    if (override) return override.replace(/\/+$/, '');
    if (location.protocol === 'file:') return 'http://127.0.0.1:3000/api/v1';
    if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
      if (location.port && location.port !== '3000') return 'http://127.0.0.1:3000/api/v1';
    }
    return '/api/v1';
  }

  /** /app/<appKey> 与 /app/<appKey>/ 都接受；`?app=` 用于无法改写的本地静态预览 */
  function readAppKey() {
    var matched = location.pathname.match(/^\/app\/([^/]+)\/?$/);
    var raw = matched ? matched[1] : params.get('app') || '';
    if (!raw) return '';
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, function (char) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char];
    });
  }

  function formatBytes(bytes) {
    if (bytes === null || bytes === undefined || !isFinite(bytes) || bytes < 0) return '未知大小';
    if (!bytes) return '0 B';
    var units = ['B', 'KB', 'MB', 'GB', 'TB'];
    var index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return (bytes / Math.pow(1024, index)).toFixed(1) + ' ' + units[index];
  }

  function formatDate(ms) {
    if (!ms) return '';
    var date = new Date(ms);
    if (isNaN(date.getTime())) return '';
    var month = String(date.getMonth() + 1).padStart(2, '0');
    var day = String(date.getDate()).padStart(2, '0');
    return date.getFullYear() + '-' + month + '-' + day;
  }

  function trimOs(value) {
    return String(value || '').replace(/\.0$/, '');
  }

  function osText(platform, minOs) {
    if (platform === 'android') return minOs ? 'Android ' + trimOs(minOs) + '+' : 'Android';
    if (platform === 'linux') return 'Linux';
    if (!minOs) return LABELS[platform] || '';
    return LABELS[platform] + ' ' + trimOs(minOs) + '+';
  }

  function archLabel(platform, arch) {
    if (!arch || arch === 'universal') return 'Universal';
    if (arch === 'arm64') return platform === 'darwin' ? 'Apple Silicon' : 'arm64';
    if (arch === 'x64') return platform === 'darwin' ? 'Intel' : 'x64';
    return arch;
  }

  function detectPlatform() {
    var override = params.get('platform');
    if (override && LABELS[override]) return override;
    var ua = navigator.userAgent.toLowerCase();
    if (/android/.test(ua)) return 'android';
    if (/iphone|ipad|ipod|mac/.test(ua)) return 'darwin';
    if (/win/.test(ua)) return 'win32';
    return 'linux';
  }

  function colorFor(key) {
    var hash = 0;
    for (var index = 0; index < key.length; index += 1) {
      hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
    }
    return palette[hash % palette.length];
  }

  function categoryLabel(category) {
    if (!category) return '软件';
    var key = String(category).toLowerCase();
    return CATEGORY_LABELS[key] || category;
  }

  function setText(id, value) {
    var node = document.getElementById(id);
    if (node) node.setAttribute('content', value);
  }

  function setAttr(id, attribute, value) {
    var node = document.getElementById(id);
    if (node) node.setAttribute(attribute, value);
  }

  /* ---------- 加载 ---------- */
  function fetchPlatform(platform) {
    var url = apiBase + '/catalog?platform=' + encodeURIComponent(platform) + '&arch=universal';
    return fetch(url)
      .then(function (response) {
        return response.json().then(function (body) {
          if (!response.ok || body.code !== 200) {
            throw new Error(body && body.message ? body.message : 'HTTP ' + response.status);
          }
          return { platform: platform, apps: (body.data && body.data.apps) || [] };
        });
      })
      .catch(function (error) {
        lastError = error && error.message ? error.message : '网络异常';
        return null;
      });
  }

  /** 最近两个公开版本；接口不可用时返回 null，页面退化为只显示当前版本 */
  function fetchHistory() {
    return fetch(apiBase + '/catalog/' + encodeURIComponent(appKey) + '/releases?limit=2')
      .then(function (response) {
        return response.json().then(function (body) {
          if (!response.ok || body.code !== 200) return null;
          return body.data && Array.isArray(body.data.releases) ? body.data.releases : null;
        });
      })
      .catch(function () {
        return null;
      });
  }

  function merge(results) {
    var map = {};
    results.forEach(function (result) {
      if (!result) return;
      result.apps.forEach(function (app) {
        var entry = map[app.appKey];
        if (!entry) {
          entry = map[app.appKey] = {
            appKey: app.appKey,
            name: app.name,
            description: app.description,
            iconUrl: app.iconUrl,
            category: app.category,
            homepage: app.homepage,
            repoUrl: app.repoUrl,
            docsUrl: app.docsUrl,
            releaseUrl: app.releaseUrl,
            themeColor: app.themeColor,
            tagline: app.tagline,
            features: app.features,
            screenshots: app.screenshots,
            artifacts: {},
            releases: {},
          };
        }
        var latest = app.latest;
        if (!latest) return;
        entry.releases[result.platform] = {
          releaseId: latest.id,
          versionCode: latest.versionCode,
          versionName: latest.versionName,
          publishedAt: latest.publishedAt,
          updateLog: latest.updateLog,
        };
        entry.artifacts[result.platform] = (latest.artifacts || []).map(function (artifact) {
          return {
            id: artifact.id,
            platform: artifact.platform,
            arch: artifact.arch,
            format: artifact.format,
            fileName: artifact.fileName,
            size: artifact.size,
            sha256: artifact.sha256,
            minOs: artifact.minOs,
            notarized: artifact.notarized,
            downloadUrl: artifact.downloadUrl,
          };
        });
      });
    });

    return Object.keys(map).map(function (key) {
      return map[key];
    });
  }

  function load() {
    state.status = 'loading';
    lastError = '';
    render();

    Promise.all(PLATFORMS.map(fetchPlatform))
      .then(function (results) {
        var ok = results.filter(Boolean);
        if (!ok.length) throw new Error(lastError || '网络异常');

        var app = merge(results).filter(function (item) {
          return item.appKey === appKey;
        })[0];

        if (!app) {
          state.status = 'notfound';
          render();
          return null;
        }

        state.app = app;
        return fetchHistory().then(function (releases) {
          state.history = releases;
          state.status = 'ready';
          render();
        });
      })
      .catch(function (error) {
        state.status = 'error';
        state.message = error && error.message ? error.message : '网络异常';
        render();
      });
  }

  /* ---------- 渲染：公共片段 ---------- */
  function platformsOf(app) {
    return PLATFORMS.filter(function (platform) {
      return (app.artifacts[platform] || []).length > 0;
    });
  }

  function allArtifacts(app) {
    var list = [];
    platformsOf(app).forEach(function (platform) {
      list = list.concat(app.artifacts[platform]);
    });
    return list;
  }

  function latestRelease(app) {
    var best = null;
    Object.keys(app.releases).forEach(function (platform) {
      var release = app.releases[platform];
      if (!best || release.versionCode > best.versionCode) best = release;
    });
    return best;
  }

  function signingText(app) {
    var mac = (app.artifacts.darwin || [])[0];
    var win = (app.artifacts.win32 || [])[0];
    var parts = [];
    if (mac) parts.push(mac.notarized ? 'macOS 已公证' : 'macOS 未公证');
    if (win) parts.push('Windows 未签名');
    return parts.length ? parts.join(' · ') : '—';
  }

  function iconMarkup(app) {
    if (app.iconUrl) {
      return '<img src="' + esc(app.iconUrl) + '" alt="' + esc(app.name) + ' 图标" />';
    }
    return (
      '<span class="ad-icon-letter" style="background:' +
      esc(app.themeColor || colorFor(app.appKey)) +
      '">' +
      esc(
        String(app.name || '?')
          .trim()
          .charAt(0)
          .toUpperCase(),
      ) +
      '</span>'
    );
  }

  function downloadMarkup(app) {
    var current = detectPlatform();
    var currentArtifacts = app.artifacts[current] || [];
    var mainArtifact = currentArtifacts[0] || null;

    var main;
    if (mainArtifact) {
      main =
        '<div class="ad-dl-main">' +
        '<a class="btn btn-gold ad-dl-primary" href="' +
        esc(mainArtifact.downloadUrl) +
        '" data-artifact="' +
        mainArtifact.id +
        '" rel="noreferrer">' +
        '<span class="ad-dl-label">下载 ' +
        esc(LABELS[current]) +
        ' 版</span>' +
        '<span class="ad-dl-size">' +
        esc(formatBytes(mainArtifact.size)) +
        '</span>' +
        '</a>' +
        '</div>';
    } else {
      main =
        '<div class="ad-dl-main">' +
        '<span class="btn btn-ghost ad-dl-primary" aria-disabled="true">' +
        '<span class="ad-dl-label">' +
        esc(LABELS[current]) +
        ' 版暂未提供</span>' +
        '</span>' +
        '</div>';
    }

    var secondaries = [];
    platformsOf(app).forEach(function (platform) {
      (app.artifacts[platform] || []).forEach(function (artifact, index) {
        if (artifact === mainArtifact) return;
        var label = LABELS[platform];
        if (platform === current && index > 0) label += ' · ' + archLabel(platform, artifact.arch);
        secondaries.push(
          '<a class="btn btn-ghost ad-dl-second" href="' +
            esc(artifact.downloadUrl) +
            '" data-artifact="' +
            artifact.id +
            '" rel="noreferrer">' +
            '<span class="ad-dl-label">' +
            esc(label) +
            '</span>' +
            '<span class="ad-dl-sub">' +
            esc(
              artifact.format.toUpperCase() +
                ' · ' +
                archLabel(platform, artifact.arch) +
                ' · ' +
                formatBytes(artifact.size) +
                ' · ' +
                osText(platform, artifact.minOs),
            ) +
            '</span>' +
            '</a>',
        );
      });
    });

    return (
      '<div class="ad-dl">' +
      main +
      (secondaries.length
        ? '<div class="ad-dl-others"><span class="hud">其他平台</span>' + secondaries.join('') + '</div>'
        : '') +
      '<p class="ad-status" aria-live="polite"></p>' +
      '</div>'
    );
  }

  function galleryMarkup(app) {
    var shots = app.screenshots || [];
    if (!shots.length) return '';

    return (
      '<section class="ad-sec" aria-labelledby="shots-title">' +
      '<div class="ad-sec-head"><h2 id="shots-title">截图</h2>' +
      '<div class="ad-gallery-nav"><span class="ad-count" data-count>01 / ' +
      String(shots.length).padStart(2, '0') +
      '</span>' +
      '<button class="ad-gbtn" type="button" data-prev aria-label="上一张截图">←</button>' +
      '<button class="ad-gbtn" type="button" data-next aria-label="下一张截图">→</button></div></div>' +
      '<div class="ad-gallery" data-gallery tabindex="0" role="group" aria-label="应用截图，可横向滑动并点击全屏查看">' +
      shots
        .map(function (src, index) {
          return (
            '<button class="ad-slide" type="button" data-shot="' +
            index +
            '" aria-label="全屏查看第 ' +
            (index + 1) +
            ' 张截图">' +
            '<img src="' +
            esc(src) +
            '" alt="' +
            esc(app.name + ' 截图 ' + (index + 1)) +
            '" loading="' +
            (index ? 'lazy' : 'eager') +
            '" />' +
            '<span class="ad-slide-cap"><span>截图 ' +
            String(index + 1).padStart(2, '0') +
            '</span><i>' +
            String(index + 1).padStart(2, '0') +
            '</i></span>' +
            '</button>'
          );
        })
        .join('') +
      '</div></section>'
    );
  }

  function featuresMarkup(app) {
    var features = app.features || [];
    if (!features.length) return '';
    return (
      '<section class="ad-sec" aria-labelledby="features-title">' +
      '<div class="ad-sec-head"><h2 id="features-title">功能</h2><span class="hud">FEATURES</span></div>' +
      '<ol class="ad-features">' +
      features
        .map(function (feature, index) {
          return (
            '<li><span class="no">' +
            String(index + 1).padStart(2, '0') +
            '</span>' +
            '<h3>' +
            esc(feature.title) +
            '</h3>' +
            '<p>' +
            esc(feature.description) +
            '</p></li>'
          );
        })
        .join('') +
      '</ol></section>'
    );
  }

  function noteLines(text) {
    return String(text || '')
      .split(/\r?\n/)
      .map(function (line) {
        return line.trim().replace(/^[-*·#]+\s*/, '');
      })
      .filter(Boolean);
  }

  function historyOf(app) {
    if (state.history && state.history.length) return state.history;

    // 接口不可用时的退化：按 versionCode 去重，最多两条
    var byCode = {};
    Object.keys(app.releases).forEach(function (platform) {
      var release = app.releases[platform];
      if (!byCode[release.versionCode]) {
        byCode[release.versionCode] = {
          versionName: release.versionName,
          versionCode: release.versionCode,
          updateLog: release.updateLog,
          publishedAt: release.publishedAt,
          status: 2,
        };
      }
    });
    return Object.keys(byCode)
      .map(function (key) {
        return byCode[key];
      })
      .sort(function (left, right) {
        return right.versionCode - left.versionCode;
      })
      .slice(0, 2);
  }

  function releasesMarkup(app) {
    var releases = historyOf(app);
    var fallback = !(state.history && state.history.length);

    var items = releases
      .map(function (release, index) {
        var lines = noteLines(release.updateLog);
        return (
          '<article class="ad-release">' +
          '<div class="ad-release-head"><h3>' +
          esc(release.versionName) +
          '</h3>' +
          '<span class="hud">' +
          esc(formatDate(release.publishedAt)) +
          ' · 构建 ' +
          release.versionCode +
          '</span>' +
          (index === 0 ? '<span class="ad-tag">当前版本</span>' : '') +
          '</div>' +
          '<div class="ad-release-body">' +
          (lines.length
            ? '<ul>' +
              lines
                .map(function (line) {
                  return '<li>' + esc(line) + '</li>';
                })
                .join('') +
              '</ul>'
            : '<p class="ad-muted">该版本未填写更新说明。</p>') +
          '</div></article>'
        );
      })
      .join('');

    return (
      '<section class="ad-sec" aria-labelledby="notes-title">' +
      '<div class="ad-sec-head"><h2 id="notes-title">更新说明</h2><span class="hud">最近两个版本</span></div>' +
      '<div class="ad-releases">' +
      items +
      '</div>' +
      (fallback ? '<p class="ad-muted ad-fallback">版本记录暂时读取不到，先显示当前发布版本。</p>' : '') +
      '</section>'
    );
  }

  function infoMarkup(app) {
    var release = latestRelease(app);
    var artifacts = allArtifacts(app);
    var primary = (app.artifacts[detectPlatform()] || [])[0] || artifacts[0];
    var systems = [];
    var seenSystem = {};
    var arches = [];
    platformsOf(app).forEach(function (platform) {
      (app.artifacts[platform] || []).forEach(function (artifact) {
        var system = osText(platform, artifact.minOs);
        if (!seenSystem[system]) {
          seenSystem[system] = true;
          systems.push(system);
        }
        var arch = archLabel(platform, artifact.arch);
        if (arches.indexOf(arch) < 0) arches.push(arch);
      });
    });

    var pairs = [
      ['版本', release ? release.versionName + ' · 构建 ' + release.versionCode : '—'],
      ['更新', release ? formatDate(release.publishedAt) : '—'],
      ['分类', categoryLabel(app.category)],
      [
        '平台',
        platformsOf(app)
          .map(function (platform) {
            return LABELS[platform];
          })
          .join(' · ') || '—',
      ],
      ['架构', arches.join(' · ') || '—'],
      ['最低系统', systems.join(' · ') || '—'],
      [
        '体积',
        artifacts
          .map(function (artifact) {
            return LABELS[artifact.platform] + ' ' + formatBytes(artifact.size);
          })
          .join(' / ') || '—',
      ],
      ['签名', signingText(app)],
      ['SHA-256', primary ? primary.sha256.slice(0, 20) + '…' : '—', true],
    ];

    var links = [
      ['主页', app.homepage],
      ['源码', app.repoUrl],
      ['帮助文档', app.docsUrl],
      ['版本发布', app.releaseUrl],
    ].filter(function (link) {
      return Boolean(link[1]);
    });

    return (
      '<div class="ad-card"><dl class="ad-kv">' +
      pairs
        .map(function (pair) {
          return (
            '<div><dt>' +
            esc(pair[0]) +
            '</dt><dd' +
            (pair[2] ? ' class="ad-mono"' : '') +
            '>' +
            esc(pair[1]) +
            '</dd></div>'
          );
        })
        .join('') +
      '</dl>' +
      (links.length
        ? '<div class="ad-links">' +
          links
            .map(function (link) {
              return '<a href="' + esc(link[1]) + '" target="_blank" rel="noreferrer">' + esc(link[0]) + '<i>↗</i></a>';
            })
            .join('') +
          '</div>'
        : '') +
      '</div>'
    );
  }

  function readyMarkup(app) {
    var release = latestRelease(app);
    var platforms = platformsOf(app);
    var meta = [
      '版本 ' + (release ? release.versionName : '—'),
      release ? formatDate(release.publishedAt) + ' 更新' : '',
      platforms
        .map(function (platform) {
          return LABELS[platform];
        })
        .join(' · '),
      signingText(app),
    ].filter(Boolean);

    return (
      '<nav class="ad-crumbs hud" aria-label="面包屑">' +
      '<a href="/">软件中心</a><span>/</span><span>' +
      esc(categoryLabel(app.category)) +
      '</span><span>/</span>' +
      '<b>' +
      esc(app.name) +
      '</b></nav>' +
      '<header class="ad-head">' +
      '<div class="ad-icon">' +
      iconMarkup(app) +
      '</div>' +
      '<div class="ad-title"><h1>' +
      esc(app.name) +
      '</h1>' +
      (app.tagline ? '<p class="ad-tagline">' + esc(app.tagline) + '</p>' : '') +
      '</div>' +
      '<div class="ad-meta">' +
      meta
        .map(function (item) {
          return '<span>' + esc(item) + '</span>';
        })
        .join('') +
      '</div>' +
      '<div class="ad-actions">' +
      downloadMarkup(app) +
      '</div>' +
      '</header>' +
      galleryMarkup(app) +
      '<div class="ad-body">' +
      '<div class="ad-col">' +
      featuresMarkup(app) +
      releasesMarkup(app) +
      '</div>' +
      '<aside class="ad-side">' +
      infoMarkup(app) +
      '</aside>' +
      '</div>'
    );
  }

  /* ---------- 渲染：状态页 ---------- */
  function notFoundMarkup() {
    return (
      '<div class="ad-notfound">' +
      '<p class="hud">404 / APPLICATION NOT FOUND</p>' +
      '<h1>没有找到这个应用。</h1>' +
      '<p class="ad-lede">链接 <code>/app/' +
      esc(appKey || '<appKey>') +
      '</code> 对应的应用不在软件目录里：可能还没有发布、已经下架，或者链接拼错了。</p>' +
      '<div class="ad-notfound-actions"><a class="btn btn-gold" href="/">返回软件目录</a></div>' +
      '<p class="ad-muted">如果你是从启动器或别人分享的链接进来，可以让对方确认应用标识（appKey）。</p>' +
      '</div>'
    );
  }

  function errorMarkup() {
    return (
      '<div class="ad-state">' +
      '<p class="hud">目录读取失败</p>' +
      '<h1>暂时读不到应用资料。</h1>' +
      '<p class="ad-lede">' +
      esc(state.message || '网络异常') +
      '。检查网络后可以重试。</p>' +
      '<div class="ad-notfound-actions"><button class="btn btn-gold" type="button" data-retry>重试</button></div>' +
      '</div>'
    );
  }

  function loadingMarkup() {
    return '<div class="ad-state ad-loading" role="status" aria-live="polite"><p class="hud">正在读取应用信息…</p></div>';
  }

  /* ---------- 渲染入口 ---------- */
  function render() {
    if (state.status === 'loading') {
      root.innerHTML = loadingMarkup();
      return;
    }
    if (state.status === 'notfound') {
      root.innerHTML = notFoundMarkup();
      applyNotFoundMeta();
      bindCommon();
      return;
    }
    if (state.status === 'error') {
      root.innerHTML = errorMarkup();
      document.title = '应用资料读取失败 · VaKao 软件中心';
      bindCommon();
      return;
    }

    var app = state.app;
    root.innerHTML = readyMarkup(app);
    applyAppMeta(app);
    bindGallery();
    bindCommon();
  }

  /* ---------- SEO ---------- */
  function applyAppMeta(app) {
    var origin = location.origin;
    var canonical = origin + '/app/' + encodeURIComponent(app.appKey);
    var description = app.tagline || app.description || app.name + ' 的下载、截图与版本说明。';
    var image = (app.screenshots && app.screenshots[0]) || origin + '/assets/img/screens/launcher.png';
    var tagline = String(app.tagline || '').replace(/[。.]$/, '');
    var title = app.name + (tagline ? ' · ' + tagline : '') + ' · VaKao 软件中心';

    document.title = title;
    setText('meta-description', description);
    setText('meta-robots', 'index,follow');
    setAttr('link-canonical', 'href', canonical);
    setText('meta-og-title', title);
    setText('meta-og-description', description);
    setText('meta-og-url', canonical);
    setText('meta-og-image', image);
    setText('meta-twitter-card', 'summary_large_image');
  }

  function applyNotFoundMeta() {
    var origin = location.origin;
    document.title = '应用不存在 · VaKao 软件中心';
    setText('meta-description', '这个应用不在 VaKao 软件中心里，可能还没有发布或链接已失效。');
    setText('meta-robots', 'noindex,follow');
    setAttr('link-canonical', 'href', origin + '/app/' + encodeURIComponent(appKey || ''));
    setText('meta-og-title', '应用不存在 · VaKao 软件中心');
    setText('meta-og-description', '这个应用不在 VaKao 软件中心里。');
    setText('meta-og-url', origin + '/app/' + encodeURIComponent(appKey || ''));
    setText('meta-og-image', origin + '/assets/img/screens/launcher.png');
  }

  /* ---------- 画廊 ---------- */
  function pad(number) {
    return String(number + 1).padStart(2, '0');
  }

  function updateCount(index) {
    var count = document.querySelector('[data-count]');
    var shots = (state.app && state.app.screenshots) || [];
    if (count) count.innerHTML = '<b>' + pad(index) + '</b> / ' + String(shots.length).padStart(2, '0');
  }

  function slideStep() {
    if (!slides.length) return 0;
    var styles = getComputedStyle(gallery);
    var gap = parseFloat(styles.columnGap || styles.gap) || 0;
    return slides[0].getBoundingClientRect().width + gap;
  }

  function syncArrows() {
    if (!gallery) return;
    var max = gallery.scrollWidth - gallery.clientWidth - 2;
    var prev = document.querySelector('[data-prev]');
    var next = document.querySelector('[data-next]');
    if (prev) prev.disabled = gallery.scrollLeft <= 2;
    if (next) next.disabled = gallery.scrollLeft >= max;
  }

  function syncGallery() {
    if (!gallery) return;
    var step = slideStep();
    var index = step ? Math.round(gallery.scrollLeft / step) : 0;
    updateCount(Math.max(0, Math.min(index, slides.length - 1)));
    syncArrows();
  }

  function bindGallery() {
    gallery = document.querySelector('[data-gallery]');
    if (!gallery) return;
    slides = Array.prototype.slice.call(gallery.querySelectorAll('.ad-slide'));

    gallery.addEventListener('scroll', syncGallery, { passive: true });
    gallery.addEventListener('keydown', function (event) {
      if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
        event.preventDefault();
        gallery.scrollBy({ left: event.key === 'ArrowRight' ? slideStep() : -slideStep(), behavior: 'smooth' });
      }
    });
    gallery.addEventListener('click', function (event) {
      var slide = event.target.closest ? event.target.closest('.ad-slide') : null;
      if (slide) openLightbox(Number(slide.getAttribute('data-shot')));
    });

    var prev = document.querySelector('[data-prev]');
    var next = document.querySelector('[data-next]');
    if (prev)
      prev.addEventListener('click', function () {
        gallery.scrollBy({ left: -slideStep(), behavior: 'smooth' });
      });
    if (next)
      next.addEventListener('click', function () {
        gallery.scrollBy({ left: slideStep(), behavior: 'smooth' });
      });

    updateCount(0);
    syncArrows();
  }

  /* ---------- 全屏查看 ---------- */
  function ensureLightbox() {
    if (lightbox) return lightbox;
    lightbox = document.createElement('dialog');
    lightbox.className = 'ad-lightbox';
    lightbox.setAttribute('aria-label', '截图全屏查看');
    lightbox.innerHTML =
      '<div class="ad-lb-inner">' +
      '<div class="ad-lb-bar"><span class="ad-count ad-lb-count"></span>' +
      '<button class="theme-btn ad-lb-close" type="button" aria-label="关闭全屏查看">✕</button></div>' +
      '<div class="ad-lb-stage"><img alt="" /></div>' +
      '<div class="ad-lb-foot"><p class="ad-lb-cap"></p><div class="ad-lb-nav">' +
      '<button class="ad-gbtn" type="button" data-lb-prev aria-label="上一张截图">←</button>' +
      '<button class="ad-gbtn" type="button" data-lb-next aria-label="下一张截图">→</button></div></div>' +
      '</div>';
    document.body.appendChild(lightbox);

    lightbox.querySelector('.ad-lb-close').addEventListener('click', function () {
      lightbox.close();
    });
    lightbox.querySelector('[data-lb-prev]').addEventListener('click', function () {
      showLightbox(lightboxIndex - 1);
    });
    lightbox.querySelector('[data-lb-next]').addEventListener('click', function () {
      showLightbox(lightboxIndex + 1);
    });
    lightbox.addEventListener('click', function (event) {
      var target = event.target;
      if (
        target === lightbox ||
        (target.classList && (target.classList.contains('ad-lb-inner') || target.classList.contains('ad-lb-stage')))
      ) {
        lightbox.close();
      }
    });
    lightbox.addEventListener('keydown', function (event) {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        showLightbox(lightboxIndex + (event.key === 'ArrowRight' ? 1 : -1));
      }
    });
    lightbox.addEventListener('close', function () {
      document.body.classList.remove('ad-lb-open');
    });
    return lightbox;
  }

  function showLightbox(index) {
    var shots = state.app.screenshots || [];
    lightboxIndex = (index + shots.length) % shots.length;
    var image = lightbox.querySelector('.ad-lb-stage img');
    image.src = shots[lightboxIndex];
    image.alt = state.app.name + ' 截图 ' + (lightboxIndex + 1);
    lightbox.querySelector('.ad-lb-cap').textContent = '截图 ' + String(lightboxIndex + 1).padStart(2, '0');
    lightbox.querySelector('.ad-lb-count').innerHTML =
      '<b>' + pad(lightboxIndex) + '</b> / ' + String(shots.length).padStart(2, '0');
  }

  function openLightbox(index) {
    ensureLightbox();
    showLightbox(index);
    document.body.classList.add('ad-lb-open');
    if (typeof lightbox.showModal === 'function') lightbox.showModal();
    else lightbox.setAttribute('open', '');
  }

  /* ---------- 下载与上报 ---------- */
  function deviceID() {
    try {
      var value = localStorage.getItem(DEVICE_KEY);
      if (!value) {
        value = 'web-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
        localStorage.setItem(DEVICE_KEY, value);
      }
      return value;
    } catch {
      return '';
    }
  }

  /** 与首页 app.js 的 reportDownloadStart 同口径 */
  function reportDownloadStart(app, artifact) {
    var release = app.releases[artifact.platform];
    if (!release) return;
    var key = String(artifact.id);
    if (reported[key]) return;
    reported[key] = true;

    var payload = {
      appKey: app.appKey,
      platform: artifact.platform,
      arch: artifact.arch,
      type: 'download_start',
      releaseId: release.releaseId,
      artifactId: artifact.id,
      toVersionCode: release.versionCode,
    };
    var device = deviceID();
    if (device) payload.deviceId = device;

    try {
      fetch(apiBase + '/updates/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true,
      }).catch(function () {
        /* 上报失败不影响下载 */
      });
    } catch {
      /* 上报失败不影响下载 */
    }
  }

  function artifactById(app, id) {
    var list = allArtifacts(app);
    for (var index = 0; index < list.length; index += 1) {
      if (String(list[index].id) === String(id)) return list[index];
    }
    return null;
  }

  /** 下载点击：不改变下载行为，只补一条 download_start 上报（与首页同口径） */
  root.addEventListener('click', function (event) {
    var link = event.target.closest ? event.target.closest('a[data-artifact]') : null;
    if (!link || !state.app) return;
    var artifact = artifactById(state.app, link.getAttribute('data-artifact'));
    if (!artifact) return;
    var status = document.querySelector('.ad-status');
    if (status) status.textContent = '正在准备 ' + artifact.fileName + '（' + formatBytes(artifact.size) + '）';
    reportDownloadStart(state.app, artifact);
  });

  /* ---------- 通用交互 ---------- */
  function bindCommon() {
    var retry = document.querySelector('[data-retry]');
    if (retry) {
      retry.addEventListener('click', function () {
        if (appKey) load();
        else {
          state.status = 'notfound';
          render();
        }
      });
    }

    var skip = document.querySelector('.ad-skip');
    if (skip)
      skip.addEventListener('click', function () {
        var target = document.getElementById('app-root');
        if (target) target.focus();
      });
  }

  /* ---------- 深浅色 ---------- */
  var themeBtn = document.getElementById('theme-btn');

  function syncThemeBtn() {
    if (!themeBtn) return;
    var isLight = document.documentElement.dataset.theme === 'light';
    themeBtn.setAttribute('aria-label', isLight ? '切换到暗色' : '切换到亮色');
    themeBtn.title = isLight ? '切换到暗色' : '切换到亮色';
  }

  if (themeBtn) {
    themeBtn.addEventListener('click', function () {
      var next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
      document.documentElement.dataset.theme = next;
      try {
        localStorage.setItem(STORE_THEME, next);
      } catch {
        /* 隐私模式忽略 */
      }
      syncThemeBtn();
    });
    syncThemeBtn();
  }

  var query = window.matchMedia('(prefers-color-scheme: light)');
  var onScheme = function (event) {
    var saved;
    try {
      saved = localStorage.getItem(STORE_THEME);
    } catch {
      saved = null;
    }
    if (saved === 'light' || saved === 'dark') return;
    document.documentElement.dataset.theme = event.matches ? 'light' : 'dark';
    syncThemeBtn();
  };
  if (query.addEventListener) query.addEventListener('change', onScheme);
  else if (query.addListener) query.addListener(onScheme);

  /* ---------- 启动 ---------- */
  if (apiLabel) apiLabel.textContent = apiBase;

  if (!appKey) {
    state.status = 'notfound';
    render();
  } else {
    load();
  }
})();
