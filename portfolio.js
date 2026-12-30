/* =========================================================
   Crepitus Studio — Hero Carousel, Multi-Board Portfolio,
   Lightbox Preview & Copy-to-Clipboard helpers
   ========================================================= */
(function () {
    'use strict';

    var CATEGORY_LABELS = {
        characters: 'Модели персонажей',
        armor: 'Броня',
        other: 'Прочее'
    };

    var SOURCE_LABELS = {
        pinterest: 'Pinterest',
        sketchfab: 'Sketchfab · 3D'
    };

    function escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function safeUrl(url) {
        var s = String(url || '').trim();
        if (!s) return '';
        if (/^https?:\/\//i.test(s)) return s;
        return '';
    }

    function fetchJsonWithFallback(url, fallbackData) {
        if (window.location.protocol === 'file:' && fallbackData) {
            return Promise.resolve(fallbackData);
        }
        return fetch(url, { cache: 'no-cache' })
            .then(function (res) {
                if (!res.ok) throw new Error('HTTP ' + res.status);
                return res.json();
            })
            .catch(function () {
                return fallbackData || null;
            });
    }

    /* ---------------------------------------------------------
       1. HERO SHOWCASE CAROUSEL (Чистая витрина рендеров)
       --------------------------------------------------------- */
    function initHeroCarousel() {
        var root = document.getElementById('hero-carousel');
        if (!root) return;

        var slidesWrap = root.querySelector('.hero-slides');
        var dotsWrap = root.querySelector('.hero-dots');
        var barWrap = root.querySelector('.hero-carousel-bar');
        var prevBtn = root.querySelector('[data-hero-prev]');
        var nextBtn = root.querySelector('[data-hero-next]');

        fetchJsonWithFallback('data/hero.json', window.CREPITUS_HERO).then(function (heroData) {
            var slides = (heroData && Array.isArray(heroData.slides) && heroData.slides.length)
                ? heroData.slides
                : [{
                    image: 'assets/hero/hero-01.jpg',
                    alt: '3D-рендер персонажа Crepitus Studio'
                }];

            var current = 0;
            var timer = null;
            var autoplayMs = (heroData && heroData.autoplayMs) || 6000;
            var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            var hasMultiple = slides.length > 1;

            slidesWrap.innerHTML = slides.map(function (s, idx) {
                return (
                    '<div class="hero-slide' + (idx === 0 ? ' is-active' : '') + '" data-slide-idx="' + idx + '">' +
                        '<img src="' + escapeHtml(s.image) + '" alt="' + escapeHtml(s.alt || 'Рендер Crepitus Studio') + '"' +
                        (idx === 0 ? ' fetchpriority="high"' : ' loading="lazy"') + '>' +
                    '</div>'
                );
            }).join('');

            if (prevBtn) prevBtn.hidden = !hasMultiple;
            if (nextBtn) nextBtn.hidden = !hasMultiple;
            if (barWrap) barWrap.hidden = !hasMultiple;

            if (!hasMultiple) {
                if (dotsWrap) dotsWrap.innerHTML = '';
                return;
            }

            dotsWrap.innerHTML = slides.map(function (s, idx) {
                return (
                    '<button type="button" class="hero-dot' + (idx === 0 ? ' is-active' : '') + '" ' +
                    'data-dot-idx="' + idx + '" aria-label="Слайд ' + (idx + 1) + ' из ' + slides.length + '"></button>'
                );
            }).join('');

            var slideEls = slidesWrap.querySelectorAll('.hero-slide');
            var dotEls = dotsWrap.querySelectorAll('.hero-dot');

            function goTo(idx) {
                current = (idx + slides.length) % slides.length;
                for (var i = 0; i < slideEls.length; i++) {
                    slideEls[i].classList.toggle('is-active', i === current);
                }
                for (var j = 0; j < dotEls.length; j++) {
                    dotEls[j].classList.toggle('is-active', j === current);
                }
            }

            function stopAutoplay() {
                if (timer !== null) {
                    clearInterval(timer);
                    timer = null;
                }
            }

            function startAutoplay() {
                if (reducedMotion || !hasMultiple) return;
                stopAutoplay();
                timer = setInterval(function () {
                    goTo(current + 1);
                }, autoplayMs);
            }

            if (prevBtn) {
                prevBtn.addEventListener('click', function () {
                    goTo(current - 1);
                    startAutoplay();
                });
            }
            if (nextBtn) {
                nextBtn.addEventListener('click', function () {
                    goTo(current + 1);
                    startAutoplay();
                });
            }
            dotsWrap.addEventListener('click', function (e) {
                var btn = e.target.closest('[data-dot-idx]');
                if (!btn) return;
                goTo(parseInt(btn.getAttribute('data-dot-idx'), 10) || 0);
                startAutoplay();
            });

            root.addEventListener('mouseenter', stopAutoplay);
            root.addEventListener('mouseleave', startAutoplay);
            root.addEventListener('focusin', stopAutoplay);
            root.addEventListener('focusout', startAutoplay);

            document.addEventListener('visibilitychange', function () {
                if (document.hidden) stopAutoplay();
                else startAutoplay();
            });

            startAutoplay();
        });
    }

    /* ---------------------------------------------------------
       2. MULTI-BOARD PORTFOLIO & LIGHTBOX
       --------------------------------------------------------- */
    function initPortfolio() {
        var boardsHost = document.getElementById('portfolio-boards');
        var filterBar = document.getElementById('portfolio-filters');
        var statusEl = document.getElementById('portfolio-sync-status');
        if (!boardsHost) return;

        var modal = document.getElementById('work-modal');
        var modalMedia = modal ? modal.querySelector('[data-modal-media]') : null;
        var modalTitle = modal ? modal.querySelector('[data-modal-title]') : null;
        var modalMeta = modal ? modal.querySelector('[data-modal-meta]') : null;
        var modalDesc = modal ? modal.querySelector('[data-modal-desc]') : null;
        var modalLink = modal ? modal.querySelector('[data-modal-link]') : null;
        var modal3dBtn = modal ? modal.querySelector('[data-modal-3d]') : null;
        var modalCloseBtns = modal ? modal.querySelectorAll('[data-modal-close]') : [];
        var modalPrevBtn = modal ? modal.querySelector('[data-modal-prev]') : null;
        var modalNextBtn = modal ? modal.querySelector('[data-modal-next]') : null;

        var allItems = [];
        var boardsMeta = [];
        var activeFilter = 'all';
        var modalList = [];
        var modalIndex = 0;
        var lastTrigger = null;

        function closeModal() {
            if (!modal) return;
            modal.hidden = true;
            document.body.classList.remove('modal-open');
            if (modalMedia) modalMedia.innerHTML = '';
            if (lastTrigger && typeof lastTrigger.focus === 'function') {
                lastTrigger.focus();
            }
        }

        function renderModalSlide(item) {
            if (!modal || !item) return;
            var imgSrc = item.thumbnail || item.remoteThumbnail || '';
            var fallbackSrc = item.remoteThumbnail || '';
            var catLabel = CATEGORY_LABELS[item.category] || item.category || 'Портфолио';
            var srcLabel = SOURCE_LABELS[item.source] || item.source || '';

            modalMedia.innerHTML = '';
            var img = document.createElement('img');
            img.src = imgSrc;
            img.alt = item.title || 'Работа Crepitus Studio';
            img.className = 'modal-preview-img';
            if (fallbackSrc && fallbackSrc !== imgSrc) {
                img.addEventListener('error', function () {
                    if (img.src !== fallbackSrc) img.src = fallbackSrc;
                });
            }
            modalMedia.appendChild(img);

            if (modalTitle) {
                var cleanTitle = (item.title || '').trim();
                modalTitle.textContent = cleanTitle || catLabel;
            }
            if (modalMeta) {
                var boardSuffix = item.board && item.source === 'pinterest' ? ' · Доска ' + item.board : '';
                var hasTitle = Boolean((item.title || '').trim());
                modalMeta.textContent = hasTitle
                    ? (catLabel + (srcLabel ? ' · ' + srcLabel + boardSuffix : ''))
                    : (srcLabel ? srcLabel + boardSuffix : '');
            }
            if (modalDesc) {
                modalDesc.textContent = item.description || '';
                modalDesc.style.display = item.description ? 'block' : 'none';
            }

            var extUrl = safeUrl(item.sourceUrl);
            if (modalLink) {
                if (extUrl) {
                    modalLink.href = extUrl;
                    modalLink.textContent = item.source === 'pinterest'
                        ? 'Открыть публикацию на Pinterest ↗'
                        : 'Открыть оригинал ↗';
                    modalLink.hidden = false;
                } else {
                    modalLink.hidden = true;
                }
            }

            if (modal3dBtn) {
                if (item.sketchfabUid) {
                    modal3dBtn.hidden = false;
                    modal3dBtn.disabled = false;
                    modal3dBtn.textContent = 'Открыть 3D-просмотр';
                    modal3dBtn.onclick = function () {
                        var isLight = document.documentElement.getAttribute('data-theme') === 'light';
                        var embedUrl = 'https://sketchfab.com/models/' +
                            encodeURIComponent(item.sketchfabUid) +
                            '/embed?autostart=1&ui_infos=0&ui_watermark=0&ui_theme=' +
                            (isLight ? 'default' : 'dark');
                        modalMedia.innerHTML =
                            '<div class="modal-3d-frame">' +
                                '<iframe title="' + escapeHtml(item.title) + ' — 3D-просмотр Sketchfab" ' +
                                'src="' + embedUrl + '" ' +
                                'allow="autoplay; fullscreen; xr-spatial-tracking" ' +
                                'allowfullscreen></iframe>' +
                            '</div>';
                        modal3dBtn.disabled = true;
                        modal3dBtn.textContent = '3D-просмотр активен';
                    };
                } else {
                    modal3dBtn.hidden = true;
                    modal3dBtn.onclick = null;
                }
            }

            var hasNav = modalList.length > 1;
            if (modalPrevBtn) modalPrevBtn.hidden = !hasNav;
            if (modalNextBtn) modalNextBtn.hidden = !hasNav;
        }

        function openModal(list, idx, trigger) {
            if (!modal || !list.length) return;
            modalList = list;
            modalIndex = (idx + list.length) % list.length;
            lastTrigger = trigger || document.activeElement;
            renderModalSlide(modalList[modalIndex]);
            modal.hidden = false;
            document.body.classList.add('modal-open');
            var closePrimary = modal.querySelector('.modal-close');
            if (closePrimary) closePrimary.focus();
        }

        if (modal) {
            for (var c = 0; c < modalCloseBtns.length; c++) {
                modalCloseBtns[c].addEventListener('click', closeModal);
            }
            if (modalPrevBtn) {
                modalPrevBtn.addEventListener('click', function () {
                    modalIndex = (modalIndex - 1 + modalList.length) % modalList.length;
                    renderModalSlide(modalList[modalIndex]);
                });
            }
            if (modalNextBtn) {
                modalNextBtn.addEventListener('click', function () {
                    modalIndex = (modalIndex + 1) % modalList.length;
                    renderModalSlide(modalList[modalIndex]);
                });
            }
            document.addEventListener('keydown', function (e) {
                if (modal.hidden) return;
                if (e.key === 'Escape') closeModal();
                else if (e.key === 'ArrowLeft' && modalList.length > 1) {
                    modalIndex = (modalIndex - 1 + modalList.length) % modalList.length;
                    renderModalSlide(modalList[modalIndex]);
                } else if (e.key === 'ArrowRight' && modalList.length > 1) {
                    modalIndex = (modalIndex + 1) % modalList.length;
                    renderModalSlide(modalList[modalIndex]);
                }
            });
        }

        function createWorkCard(item, listRef, idx) {
            var titleText = (item.title || '').trim();
            var catLabel = CATEGORY_LABELS[item.category] || 'Портфолио';

            var card = document.createElement('article');
            card.className = titleText ? 'work-card' : 'work-card work-card--image-only';

            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'work-card-trigger';
            btn.setAttribute(
                'aria-label',
                titleText ? ('Открыть работу: ' + titleText) : ('Открыть работу из раздела «' + catLabel + '»')
            );

            var thumbWrap = document.createElement('div');
            thumbWrap.className = 'work-thumb';

            var img = document.createElement('img');
            img.src = item.thumbnail || item.remoteThumbnail || '';
            img.alt = titleText || ('Авторская работа — ' + catLabel);
            img.loading = 'lazy';
            img.decoding = 'async';
            if (item.remoteThumbnail && item.remoteThumbnail !== img.src) {
                img.addEventListener('error', function () {
                    if (img.src !== item.remoteThumbnail) img.src = item.remoteThumbnail;
                });
            }
            thumbWrap.appendChild(img);
            btn.appendChild(thumbWrap);

            if (titleText) {
                var body = document.createElement('div');
                body.className = 'work-body';

                var titleEl = document.createElement('h4');
                titleEl.className = 'work-title';
                titleEl.textContent = titleText;
                body.appendChild(titleEl);

                btn.appendChild(body);
            }

            btn.addEventListener('click', function () {
                openModal(listRef, idx, btn);
            });

            card.appendChild(btn);
            return card;
        }

        function createCarouselRow(opts) {
            var items = opts.items || [];
            if (!items.length) return null;

            var block = document.createElement('div');
            block.className = 'board-carousel-block';

            var header = document.createElement('div');
            header.className = 'board-carousel-header';

            var headingGroup = document.createElement('div');
            headingGroup.className = 'board-heading-group';

            var titleRow = document.createElement('div');
            titleRow.className = 'board-title-row';

            var h3 = document.createElement('h3');
            h3.textContent = opts.title;
            titleRow.appendChild(h3);

            headingGroup.appendChild(titleRow);

            var controls = document.createElement('div');
            controls.className = 'board-controls';

            var extUrl = safeUrl(opts.externalUrl);
            if (extUrl) {
                var link = document.createElement('a');
                link.href = extUrl;
                link.target = '_blank';
                link.rel = 'noopener noreferrer';
                link.className = 'board-ext-link';
                link.textContent = opts.externalLabel || 'Доска на Pinterest ↗';
                controls.appendChild(link);
            }

            var prevBtn = document.createElement('button');
            prevBtn.type = 'button';
            prevBtn.className = 'carousel-nav-btn';
            prevBtn.setAttribute('aria-label', 'Прокрутить «' + opts.title + '» назад');
            prevBtn.textContent = '◀';

            var nextBtn = document.createElement('button');
            nextBtn.type = 'button';
            nextBtn.className = 'carousel-nav-btn';
            nextBtn.setAttribute('aria-label', 'Прокрутить «' + opts.title + '» вперёд');
            nextBtn.textContent = '▶';

            controls.appendChild(prevBtn);
            controls.appendChild(nextBtn);

            header.appendChild(headingGroup);
            header.appendChild(controls);

            var track = document.createElement('div');
            track.className = 'carousel-track';
            track.setAttribute('role', 'region');
            track.setAttribute('aria-label', opts.title);
            track.tabIndex = 0;

            for (var i = 0; i < items.length; i++) {
                track.appendChild(createWorkCard(items[i], items, i));
            }

            function scrollStep(dir) {
                var amount = Math.max(260, Math.round(track.clientWidth * 0.78));
                track.scrollBy({ left: dir * amount, behavior: 'smooth' });
            }

            prevBtn.addEventListener('click', function () { scrollStep(-1); });
            nextBtn.addEventListener('click', function () { scrollStep(1); });

            block.appendChild(header);
            block.appendChild(track);
            return block;
        }

        function renderPortfolio() {
            boardsHost.innerHTML = '';

            if (activeFilter === 'all') {
                var boardOrder = boardsMeta.length ? boardsMeta : [
                    {
                        key: 'characters',
                        title: 'Модели персонажей',
                        subtitle: 'Персонажи, модели для Figura и авторские рендеры с доски CrepitusStudio',
                        pinterestBoardName: 'CrepitusStudio',
                        pinterestUrl: 'https://ru.pinterest.com/bildyboy/crepitusstudio/'
                    },
                    {
                        key: 'armor',
                        title: 'Броня',
                        subtitle: 'Кастомная броня, экипировка и иконки инвентаря с доски Armor',
                        pinterestBoardName: 'Armor',
                        pinterestUrl: 'https://ru.pinterest.com/bildyboy/armor/'
                    }
                ];

                boardOrder.forEach(function (board) {
                    var matching = allItems.filter(function (it) {
                        return it.category === board.key;
                    });
                    if (!matching.length) return;

                    var row = createCarouselRow({
                        title: board.title,
                        subtitle: board.subtitle,
                        items: matching,
                        externalUrl: board.pinterestUrl,
                        externalLabel: 'Доска ' + (board.pinterestBoardName || board.title) + ' ↗'
                    });
                    if (row) boardsHost.appendChild(row);
                });
                return;
            }

            var filtered = [];
            var sectionTitle = 'Работы';
            var sectionSub = '';
            var extUrl = '';
            var extLabel = '';

            if (activeFilter !== 'all') {
                var matchedBoard = boardsMeta.find(function (b) { return b.key === activeFilter; });
                filtered = allItems.filter(function (it) { return it.category === activeFilter; });
                sectionTitle = matchedBoard ? matchedBoard.title : (CATEGORY_LABELS[activeFilter] || 'Портфолио');
                sectionSub = matchedBoard ? matchedBoard.subtitle : '';
                extUrl = matchedBoard ? matchedBoard.pinterestUrl : '';
                extLabel = matchedBoard
                    ? 'Доска ' + (matchedBoard.pinterestBoardName || matchedBoard.title) + ' ↗'
                    : 'Открыть на Pinterest ↗';
            }

            if (!filtered.length) return;

            var gridBlock = document.createElement('div');
            gridBlock.className = 'board-carousel-block';

            var head = document.createElement('div');
            head.className = 'board-carousel-header';
            head.innerHTML =
                '<div class="board-heading-group">' +
                    '<div class="board-title-row"><h3>' + escapeHtml(sectionTitle) + '</h3></div>' +
                '</div>' +
                (safeUrl(extUrl)
                    ? '<div class="board-controls"><a class="board-ext-link" target="_blank" rel="noopener noreferrer" href="' +
                      escapeHtml(safeUrl(extUrl)) + '">' + escapeHtml(extLabel) + '</a></div>'
                    : '');

            var grid = document.createElement('div');
            grid.className = 'portfolio-grid';
            for (var i = 0; i < filtered.length; i++) {
                grid.appendChild(createWorkCard(filtered[i], filtered, i));
            }

            gridBlock.appendChild(head);
            gridBlock.appendChild(grid);
            boardsHost.appendChild(gridBlock);
        }

        function buildFilters() {
            if (!filterBar) return;

            var defs = [
                { key: 'all', label: 'Все доски', count: allItems.length }
            ];

            boardsMeta.forEach(function (b) {
                var cnt = allItems.filter(function (x) { return x.category === b.key; }).length;
                if (cnt > 0) {
                    defs.push({ key: b.key, label: b.title, count: cnt });
                }
            });

            filterBar.innerHTML = defs
                .filter(function (d) { return d.count > 0; })
                .map(function (d) {
                    var active = d.key === activeFilter ? ' is-active' : '';
                    return (
                        '<button type="button" class="filter-pill' + active + '" data-filter="' + d.key + '">' +
                            escapeHtml(d.label) + ' <span class="filter-count">' + d.count + '</span>' +
                        '</button>'
                    );
                })
                .join('');

            filterBar.addEventListener('click', function (e) {
                var btn = e.target.closest('[data-filter]');
                if (!btn) return;
                activeFilter = btn.getAttribute('data-filter') || 'all';
                var pills = filterBar.querySelectorAll('.filter-pill');
                for (var i = 0; i < pills.length; i++) {
                    pills[i].classList.toggle('is-active', pills[i] === btn);
                }
                renderPortfolio();
            });
        }

        fetchJsonWithFallback('data/portfolio.json', window.CREPITUS_PORTFOLIO)
            .then(function (data) {
                if (data && Array.isArray(data.items) && data.items.length) {
                    return data;
                }
                return fetchJsonWithFallback('data/featured.json', window.CREPITUS_FEATURED);
            })
            .then(function (data) {
                allItems = (data && Array.isArray(data.items)) ? data.items : [];
                boardsMeta = (data && Array.isArray(data.boards)) ? data.boards : [];
                if (statusEl && data && data.updatedAt) {
                    var d = new Date(data.updatedAt);
                    if (!isNaN(d.getTime())) {
                        statusEl.textContent = 'Каталог обновлён: ' + d.toLocaleDateString('ru-RU');
                    }
                }
                buildFilters();
                renderPortfolio();
            });
    }

    /* ---------------------------------------------------------
       3. COPY-TO-CLIPBOARD FOR EMAIL & DISCORD (NO MAILTO)
       --------------------------------------------------------- */
    function copyText(value) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            return navigator.clipboard.writeText(value).catch(function () {
                fallbackCopy(value);
            });
        }
        fallbackCopy(value);
        return Promise.resolve();
    }

    function fallbackCopy(value) {
        var ta = document.createElement('textarea');
        ta.value = value;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); } catch (_) {}
        document.body.removeChild(ta);
    }

    function initCopyButtons() {
        var nodes = document.querySelectorAll('[data-copy]');
        for (var i = 0; i < nodes.length; i++) {
            (function (el) {
                el.addEventListener('click', function () {
                    var value = el.getAttribute('data-copy') || '';
                    if (!value) return;

                    copyText(value).then(function () {
                        el.classList.add('is-copied');

                        var hint = el.querySelector('.contact-hint');
                        if (hint) {
                            var origHint = hint.getAttribute('data-orig') || hint.textContent;
                            hint.setAttribute('data-orig', origHint);
                            hint.textContent = 'Скопировано в буфер ✓';
                            clearTimeout(el._copyTimer);
                            el._copyTimer = setTimeout(function () {
                                el.classList.remove('is-copied');
                                hint.textContent = origHint;
                            }, 2000);
                            return;
                        }

                        var origText = el.getAttribute('data-orig-text') || el.textContent;
                        el.setAttribute('data-orig-text', origText);
                        var copiedLabel = el.getAttribute('data-copied-label') || (origText + ' ✓ скопировано');
                        el.textContent = copiedLabel;
                        clearTimeout(el._copyTimer);
                        el._copyTimer = setTimeout(function () {
                            el.classList.remove('is-copied');
                            el.textContent = origText;
                        }, 2000);
                    });
                });
            })(nodes[i]);
        }
    }

    function boot() {
        initHeroCarousel();
        initPortfolio();
        initCopyButtons();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
})();
