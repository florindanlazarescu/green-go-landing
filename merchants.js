(() => {
    const merchantList = document.getElementById('merchant-list');
    const merchantStatus = document.getElementById('merchant-status');
    const merchantCount = document.getElementById('merchant-count');
    const merchantRetry = document.getElementById('merchant-retry');
    if (!merchantList || !merchantStatus) return;

    const isLaunch = merchantList.dataset.layout === 'launch';
    const REQUEST_TIMEOUT_MS = 10000;
    const activeMerchantPriority = new Map([
        [1, 0], // Ograda Urbana
        [5, 1], // Sarea'N Bucate
        [7, 2], // Krepe Cafe
        [8, 3], // WayCup Breakfast & Fast Bites
    ]);
    // CORECȚIE TEMPORARĂ: numele din baza de date a aplicației este greșit.
    // Se scoate după ce numele este corectat în administrarea aplicației GreenGO.
    const merchantNameOverrides = new Map([
        [8, 'WayCup Breakfast & Fast Bites'], // în aplicație apare ca „Wake Up Cafe”
    ]);
    // CORECȚIE TEMPORARĂ: logo-ul corect, până este încărcat în administrarea aplicației.
    const merchantImageOverrides = new Map([
        [8, '/poze/optimized/waycup-logo.jpg'],
    ]);

    const timeInSeconds = (time) => {
        const [hours, minutes, seconds = 0] = time.split(':').map(Number);
        return hours * 3600 + minutes * 60 + seconds;
    };
    const isValidTime = time => typeof time === 'string' &&
        /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?$/.test(time);

    const currentBucharestTime = () => {
        const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Europe/Bucharest',
            weekday: 'short',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hourCycle: 'h23'
        }).formatToParts(new Date()).map(part => [part.type, part.value]));
        return {
            day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday),
            seconds: timeInSeconds(`${parts.hour}:${parts.minute}:${parts.second}`)
        };
    };

    const isClosed = (merchant, now) => merchant.isTempClosed ||
        (merchant.openingHours.length > 0 && !merchant.openingHours.some(hours =>
            hours.dayOfWeek === now.day &&
            now.seconds >= timeInSeconds(hours.openTime) &&
            now.seconds < timeInSeconds(hours.closeTime)
        ));

    const createMerchantCard = (merchant, now) => {
        const comingSoon = merchant.isComingSoon;
        const closed = isClosed(merchant, now);
        // Pe pagina de lansare cardurile nu au link: aplicația nu se folosește înainte de lansare.
        const card = document.createElement(isLaunch || comingSoon ? 'div' : 'a');
        card.className = isLaunch ? 'tile' : (comingSoon ? 'logo-item' : 'logo-item active');
        if (!isLaunch && !comingSoon) {
            card.href = `https://app.green-go.ro/merchant/menu?id=${encodeURIComponent(merchant.id)}`;
            card.target = '_blank';
            card.rel = 'noopener noreferrer';
        }

        const imageContainer = isLaunch ? card : document.createElement('div');
        if (!isLaunch) imageContainer.className = 'merchant-img-container';
        const showImageUnavailable = () => {
            const fallback = document.createElement('span');
            if (isLaunch) fallback.className = 'image-unavailable';
            fallback.textContent = 'Imagine indisponibilă';
            return fallback;
        };
        const imageSrc = merchantImageOverrides.get(merchant.id) ?? merchant.image;
        if (imageSrc) {
            const image = document.createElement('img');
            image.alt = '';
            image.loading = 'lazy';
            if (isLaunch) { image.width = 320; image.height = 200; image.decoding = 'async'; }
            image.addEventListener('error', () => {
                console.error(`Could not load image for merchant ${merchant.id}`);
                image.replaceWith(showImageUnavailable());
            }, { once: true });
            image.src = imageSrc;
            imageContainer.appendChild(image);
        } else {
            imageContainer.appendChild(showImageUnavailable());
        }

        const name = document.createElement('span');
        if (isLaunch) name.className = 'nm';
        name.textContent = merchantNameOverrides.get(merchant.id) ?? merchant.name;
        if (!isLaunch) card.appendChild(imageContainer);
        card.appendChild(name);
        if (comingSoon || closed || isLaunch) {
            const badge = document.createElement('span');
            badge.className = isLaunch ? (comingSoon || closed ? 'st soon' : 'st') : 'soon-badge';
            badge.textContent = comingSoon ? 'În curând' : (closed ? 'Închis' : 'Partener GreenGO');
            card.appendChild(badge);
        }
        return card;
    };

    const setBusy = (busy) => {
        if (merchantList.setAttribute) merchantList.setAttribute('aria-busy', busy ? 'true' : 'false');
    };

    const fetchWithTimeout = (url) => {
        if (typeof AbortController === 'undefined' || typeof setTimeout === 'undefined') return fetch(url);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        return fetch(url, { signal: controller.signal }).finally(() => clearTimeout(timer));
    };

    const fetchAndDisplayMerchants = async () => {
        setBusy(true);
        if (merchantRetry) merchantRetry.hidden = true;
        try {
            const response = await fetchWithTimeout('https://app.green-go.ro/api/merchant/name');
            if (!response.ok) throw new Error(`Merchants request failed: HTTP ${response.status}`);
            const data = await response.json();
            if (!data || !Array.isArray(data.merchants) || !data.merchants.every(merchant =>
                merchant !== null &&
                Number.isFinite(merchant.id) &&
                typeof merchant.name === 'string' &&
                typeof merchant.isTempClosed === 'boolean' &&
                typeof merchant.isComingSoon === 'boolean' &&
                Array.isArray(merchant.openingHours) &&
                merchant.openingHours.every(hours =>
                    hours !== null &&
                    Number.isInteger(hours.dayOfWeek) &&
                    hours.dayOfWeek >= 0 && hours.dayOfWeek <= 6 &&
                    isValidTime(hours.openTime) && isValidTime(hours.closeTime)
                ) &&
                (merchant.image == null || typeof merchant.image === 'string')
            )) {
                throw new Error('Invalid merchants response');
            }

            const activeMerchants = data.merchants.filter(merchant => !merchant.isComingSoon);
            const upcomingMerchants = data.merchants.filter(merchant => merchant.isComingSoon);
            const priorityOf = merchant => activeMerchantPriority.get(merchant.id) ?? activeMerchantPriority.size;
            activeMerchants.sort((left, right) => priorityOf(left) - priorityOf(right));

            const orderedMerchants = [...activeMerchants, ...upcomingMerchants];
            const now = currentBucharestTime();
            merchantList.replaceChildren(...orderedMerchants.map(merchant => createMerchantCard(merchant, now)));
            if (merchantCount) {
                merchantCount.textContent = String(activeMerchants.length);
            }
            merchantStatus.hidden = data.merchants.length > 0;
            if (data.merchants.length === 0) {
                merchantStatus.textContent = 'Momentan nu sunt restaurante disponibile.';
            }
        } catch (error) {
            console.error('Could not load merchants:', error);
            if (isLaunch) merchantList.replaceChildren();
            merchantStatus.hidden = false;
            merchantStatus.textContent = isLaunch
                ? 'Nu am putut încărca restaurantele acum.'
                : 'Nu am putut încărca restaurantele. Reîncarcă pagina pentru a încerca din nou.';
            if (merchantRetry) merchantRetry.hidden = false;
            if (merchantCount) merchantCount.textContent = '—';
        } finally {
            setBusy(false);
        }
    };

    if (merchantRetry) {
        merchantRetry.addEventListener('click', () => {
            merchantStatus.hidden = true;
            fetchAndDisplayMerchants();
        });
    }
    fetchAndDisplayMerchants();
})();
