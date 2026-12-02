(() => {
  const COUNTRIES_URL = "https://cdn.jsdelivr.net/npm/world-countries@latest/countries.json";
  const PRIMARY_RATES_URL = "https://open.er-api.com/v6/latest/INR";
  const FALLBACK_RATES_URL = "https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/inr.json";
  const IST_TIMEZONE = "Asia/Kolkata";

  // Capital / primary timezone overrides for multi-timezone or missing-tz countries
  const PRIMARY_TZ_OVERRIDES = {
    AU: "Australia/Sydney",
    BR: "America/Sao_Paulo",
    BV: "UTC",
    CA: "America/Toronto",
    CD: "Africa/Kinshasa",
    CL: "America/Santiago",
    CN: "Asia/Shanghai",
    EC: "America/Guayaquil",
    ES: "Europe/Madrid",
    FM: "Pacific/Pohnpei",
    GL: "America/Nuuk",
    HM: "Indian/Kerguelen",
    ID: "Asia/Jakarta",
    KI: "Pacific/Tarawa",
    KZ: "Asia/Almaty",
    MN: "Asia/Ulaanbaatar",
    MX: "America/Mexico_City",
    NZ: "Pacific/Auckland",
    PF: "Pacific/Tahiti",
    PT: "Europe/Lisbon",
    RU: "Europe/Moscow",
    US: "America/New_York",
    XK: "Europe/Belgrade",
  };

  // Fallback currency info for territories missing currency metadata in world-countries
  const CURRENCY_OVERRIDES = {
    FM: { code: "USD", name: "United States dollar", symbol: "$" },
    ZW: { code: "ZWG", name: "Zimbabwe Gold", symbol: "ZiG" },
  };

  const state = {
    rawCountries: [],
    ratesInrPerUnit: {}, // e.g. { GBP: 120.54, USD: 92.59 }
    rows: [],
    searchQuery: "",
    sortBy: "country-asc",
    rateProviderDate: "",
    isLoading: false,
  };

  const els = {
    body: document.getElementById("countriesBody"),
    cards: document.getElementById("cardsContainer"),
    search: document.getElementById("searchInput"),
    sortSelect: document.getElementById("sortSelect"),
    refreshBtn: document.getElementById("refreshBtn"),
    refreshIcon: document.getElementById("refreshIcon"),
    refreshLabel: document.getElementById("refreshLabel"),
    rowCount: document.getElementById("rowCount"),
    lastUpdated: document.getElementById("lastUpdated"),
    errorBanner: document.getElementById("errorBanner"),
    sortHeaderBtns: document.querySelectorAll("[data-sort-col]"),
  };

  /**
   * Returns the UTC offset in minutes for a given Date and IANA timezone.
   */
  function getTimezoneOffsetMinutes(date, timeZone) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).formatToParts(date);

    const map = {};
    for (const part of parts) {
      if (part.type !== "literal") map[part.type] = Number(part.value);
    }
    const hour = map.hour === 24 ? 0 : map.hour;
    const asUtc = Date.UTC(map.year, map.month - 1, map.day, hour, map.minute, map.second);
    return (asUtc - date.getTime()) / 60000;
  }

  /**
   * Returns { year, month, day } for "today" in the given timezone.
   */
  function getDatePartsInZone(date, timeZone) {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const map = {};
    for (const part of parts) {
      if (part.type !== "literal") map[part.type] = Number(part.value);
    }
    return { year: map.year, month: map.month, day: map.day };
  }

  /**
   * Resolves the representative IANA timezone and timezone count for a country.
   */
  function resolveCountryTimezone(cca2) {
    const ctInfo = window.ct ? window.ct.getCountry(cca2) : null;
    let zones = [];
    if (ctInfo && Array.isArray(ctInfo.timezones) && ctInfo.timezones.length > 0) {
      const primaryOnly = ctInfo.timezones.filter((tz) => {
        const tzObj = window.ct.getTimezone(tz);
        return tzObj && Array.isArray(tzObj.countries) && tzObj.countries[0] === cca2;
      });
      zones = primaryOnly.length > 0 ? primaryOnly : ctInfo.timezones;
    }

    const primary = PRIMARY_TZ_OVERRIDES[cca2] || zones[0] || null;
    return {
      primaryTz: primary,
      zoneCount: zones.length || (primary ? 1 : 0),
    };
  }

  /**
   * Computes what time 9:00 AM today in `timeZone` corresponds to in IST (Asia/Kolkata).
   */
  function computeNineAmInIst(timeZone) {
    if (!timeZone) {
      return { display: "—", dayDiffLabel: "", sortMinutes: null };
    }

    try {
      const now = new Date();
      const localToday = getDatePartsInZone(now, timeZone);
      const utcGuess = Date.UTC(localToday.year, localToday.month - 1, localToday.day, 9, 0, 0);

      // Two-pass offset lookup ensures accuracy around DST transition boundaries
      const offset1 = getTimezoneOffsetMinutes(new Date(utcGuess), timeZone);
      let instantMs = utcGuess - offset1 * 60000;
      const offset2 = getTimezoneOffsetMinutes(new Date(instantMs), timeZone);
      instantMs = utcGuess - offset2 * 60000;

      const targetInstant = new Date(instantMs);
      const istFormatted = new Intl.DateTimeFormat("en-US", {
        timeZone: IST_TIMEZONE,
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      }).format(targetInstant);

      const istDate = getDatePartsInZone(targetInstant, IST_TIMEZONE);
      const localDayStamp = Date.UTC(localToday.year, localToday.month - 1, localToday.day);
      const istDayStamp = Date.UTC(istDate.year, istDate.month - 1, istDate.day);
      const dayDiff = Math.round((istDayStamp - localDayStamp) / 86400000);

      const istHourParts = new Intl.DateTimeFormat("en-US", {
        timeZone: IST_TIMEZONE,
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).formatToParts(targetInstant);
      const hMap = {};
      for (const p of istHourParts) {
        if (p.type !== "literal") hMap[p.type] = Number(p.value);
      }
      const istHour = hMap.hour === 24 ? 0 : hMap.hour;
      const sortMinutes = dayDiff * 1440 + istHour * 60 + hMap.minute;

      let dayDiffLabel = "";
      if (dayDiff > 0) dayDiffLabel = `+${dayDiff}d`;
      else if (dayDiff < 0) dayDiffLabel = `${dayDiff}d`;

      return {
        display: istFormatted,
        dayDiffLabel,
        sortMinutes,
      };
    } catch {
      return { display: "—", dayDiffLabel: "", sortMinutes: null };
    }
  }

  /**
   * Fetches live INR exchange rates from primary and fallback public APIs.
   * Returns a map of { CURRENCY_CODE: valueInInr } where 1 unit of currency = X INR.
   */
  async function fetchLiveRates() {
    const inrPerUnit = { INR: 1 };
    let updatedLabel = "";

    const [primaryRes, fallbackRes] = await Promise.allSettled([
      fetch(PRIMARY_RATES_URL, { cache: "no-store" }),
      fetch(FALLBACK_RATES_URL, { cache: "no-store" }),
    ]);

    let hasAnyRates = false;

    if (fallbackRes.status === "fulfilled" && fallbackRes.value.ok) {
      const fbData = await fallbackRes.value.json();
      if (fbData && fbData.inr) {
        for (const [codeLower, perInr] of Object.entries(fbData.inr)) {
          if (typeof perInr === "number" && perInr > 0) {
            inrPerUnit[codeLower.toUpperCase()] = 1 / perInr;
          }
        }
        updatedLabel = fbData.date || "";
        hasAnyRates = true;
      }
    }

    if (primaryRes.status === "fulfilled" && primaryRes.value.ok) {
      const prData = await primaryRes.value.json();
      if (prData && prData.result === "success" && prData.rates) {
        for (const [code, perInr] of Object.entries(prData.rates)) {
          if (typeof perInr === "number" && perInr > 0) {
            inrPerUnit[code.toUpperCase()] = 1 / perInr;
          }
        }
        updatedLabel = prData.time_last_update_utc || updatedLabel;
        hasAnyRates = true;
      }
    }

    if (!hasAnyRates) {
      throw new Error("Could not fetch live exchange rates from public APIs.");
    }

    return { inrPerUnit, updatedLabel };
  }

  /**
   * Selects the primary currency for a country, preferring one with a live rate.
   */
  function resolveCurrency(country, ratesInrPerUnit) {
    if (CURRENCY_OVERRIDES[country.cca2]) {
      const ov = CURRENCY_OVERRIDES[country.cca2];
      return {
        code: ov.code,
        name: ov.name,
        symbol: ov.symbol,
        rateInr: ratesInrPerUnit[ov.code] ?? null,
      };
    }

    const entries = Object.entries(country.currencies || {});
    if (entries.length === 0) {
      return { code: "", name: "", symbol: "", rateInr: null };
    }

    const matched = entries.find(([code]) => ratesInrPerUnit[code] != null) || entries[0];
    const [code, meta] = matched;
    return {
      code,
      name: meta?.name || code,
      symbol: meta?.symbol || code,
      rateInr: ratesInrPerUnit[code] ?? null,
    };
  }

  function formatInrValue(value) {
    if (value == null || !Number.isFinite(value)) return "—";
    if (value >= 1) {
      return `₹${value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }
    if (value >= 0.01) {
      return `₹${value.toFixed(4)}`;
    }
    return `₹${value.toFixed(6)}`;
  }

  function buildRows() {
    state.rows = state.rawCountries.map((country) => {
      const name = country.name?.common || country.cca2;
      const flag = country.flag || "";
      const languages = Object.values(country.languages || {});
      const languagesText = languages.length > 0 ? languages.join(", ") : "—";

      const { primaryTz, zoneCount } = resolveCountryTimezone(country.cca2);
      const istInfo = computeNineAmInIst(primaryTz);
      const currency = resolveCurrency(country, state.ratesInrPerUnit);

      const currencyDisplay = currency.code
        ? currency.symbol && currency.symbol !== currency.code
          ? `${currency.code} (${currency.symbol})`
          : currency.code
        : "—";

      return {
        cca2: country.cca2,
        name,
        flag,
        languagesText,
        primaryTz,
        zoneCount,
        istDisplay: istInfo.display,
        istDayDiff: istInfo.dayDiffLabel,
        istSortMinutes: istInfo.sortMinutes,
        currencyCode: currency.code,
        currencyName: currency.name,
        currencyDisplay,
        rateInr: currency.rateInr,
        rateFormatted: formatInrValue(currency.rateInr),
      };
    });
  }

  function getFilteredAndSortedRows() {
    const q = state.searchQuery.trim().toLowerCase();
    let list = state.rows;

    if (q) {
      list = list.filter((r) =>
        r.name.toLowerCase().includes(q) ||
        r.languagesText.toLowerCase().includes(q) ||
        r.currencyCode.toLowerCase().includes(q) ||
        r.currencyName.toLowerCase().includes(q) ||
        r.currencyDisplay.toLowerCase().includes(q)
      );
    }

    const sorted = [...list];
    sorted.sort((a, b) => {
      switch (state.sortBy) {
        case "country-desc":
          return b.name.localeCompare(a.name);
        case "rate-desc": {
          if (a.rateInr == null && b.rateInr == null) return a.name.localeCompare(b.name);
          if (a.rateInr == null) return 1;
          if (b.rateInr == null) return -1;
          return b.rateInr - a.rateInr || a.name.localeCompare(b.name);
        }
        case "rate-asc": {
          if (a.rateInr == null && b.rateInr == null) return a.name.localeCompare(b.name);
          if (a.rateInr == null) return 1;
          if (b.rateInr == null) return -1;
          return a.rateInr - b.rateInr || a.name.localeCompare(b.name);
        }
        case "currency-asc": {
          if (!a.currencyCode && !b.currencyCode) return a.name.localeCompare(b.name);
          if (!a.currencyCode) return 1;
          if (!b.currencyCode) return -1;
          return a.currencyCode.localeCompare(b.currencyCode) || a.name.localeCompare(b.name);
        }
        case "currency-desc": {
          if (!a.currencyCode && !b.currencyCode) return a.name.localeCompare(b.name);
          if (!a.currencyCode) return 1;
          if (!b.currencyCode) return -1;
          return b.currencyCode.localeCompare(a.currencyCode) || a.name.localeCompare(b.name);
        }
        case "ist-asc": {
          if (a.istSortMinutes == null && b.istSortMinutes == null) return a.name.localeCompare(b.name);
          if (a.istSortMinutes == null) return 1;
          if (b.istSortMinutes == null) return -1;
          return a.istSortMinutes - b.istSortMinutes || a.name.localeCompare(b.name);
        }
        case "ist-desc": {
          if (a.istSortMinutes == null && b.istSortMinutes == null) return a.name.localeCompare(b.name);
          if (a.istSortMinutes == null) return 1;
          if (b.istSortMinutes == null) return -1;
          return b.istSortMinutes - a.istSortMinutes || a.name.localeCompare(b.name);
        }
        case "country-asc":
        default:
          return a.name.localeCompare(b.name);
      }
    });

    return sorted;
  }

  function updateSortIndicators() {
    const [activeCol, activeDir] = state.sortBy.split("-");
    els.sortHeaderBtns.forEach((btn) => {
      const col = btn.getAttribute("data-sort-col");
      const indicator = btn.querySelector(".sort-indicator");
      if (!indicator) return;
      if (col === activeCol) {
        indicator.textContent = activeDir === "asc" ? "▲" : "▼";
      } else {
        indicator.textContent = "⇅";
        indicator.classList.toggle("text-slate-400", true);
        indicator.classList.toggle("text-indigo-600", false);
        return;
      }
      indicator.classList.toggle("text-slate-400", false);
      indicator.classList.toggle("text-indigo-600", true);
    });
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderTable() {
    const rows = getFilteredAndSortedRows();
    els.rowCount.textContent = `${rows.length} ${rows.length === 1 ? "country" : "countries"}`;
    updateSortIndicators();

    if (rows.length === 0) {
      els.cards.innerHTML = `
        <div class="col-span-full bg-white border border-slate-200 rounded-xl p-6 text-center text-sm text-slate-500">
          No matching countries found.
        </div>
      `;
      els.body.innerHTML = `
        <tr>
          <td colspan="5" class="py-10 text-center text-slate-500">
            No matching countries found.
          </td>
        </tr>
      `;
      return;
    }

    const cardsHtml = [];
    const tableHtml = [];

    for (const r of rows) {
      const tzLabel =
        r.zoneCount > 1 && r.primaryTz
          ? r.primaryTz.split("/").pop().replace(/_/g, " ")
          : "";

      const tzBadge = tzLabel
        ? `<span class="ml-1 text-[11px] text-slate-400" title="Representative zone: ${escapeHtml(r.primaryTz)} (${r.zoneCount} zones)">(${escapeHtml(tzLabel)})</span>`
        : "";

      const dayBadge = r.istDayDiff
        ? `<span class="ml-1 inline-block px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-100 text-amber-800">${escapeHtml(r.istDayDiff)}</span>`
        : "";

      cardsHtml.push(`
        <article class="bg-white border border-slate-200 rounded-xl p-3 shadow-xs min-w-0">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0 flex items-start gap-1.5">
              <span class="text-base leading-snug shrink-0" aria-hidden="true">${escapeHtml(r.flag)}</span>
              <h2 class="font-semibold text-sm text-slate-900 leading-snug break-words">${escapeHtml(r.name)}</h2>
            </div>
            <div class="shrink-0 text-right">
              <div class="font-mono font-bold text-sm text-slate-900 tabular-nums leading-snug">${escapeHtml(r.rateFormatted)}</div>
              <div class="text-[11px] font-medium text-slate-500">${escapeHtml(r.currencyDisplay)}</div>
            </div>
          </div>
          <div class="mt-2 pt-2 border-t border-slate-100 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs">
            <div class="text-slate-600 shrink-0">
              <span>9 AM =</span>
              <span class="font-semibold text-slate-900">${escapeHtml(r.istDisplay)}</span>
              <span class="text-slate-500">IST</span>${dayBadge}${tzBadge}
            </div>
            <div class="text-slate-600 min-w-0 break-words text-right flex-1">
              ${escapeHtml(r.languagesText)}
            </div>
          </div>
        </article>
      `);

      tableHtml.push(`
        <tr class="hover:bg-indigo-50/40 transition-colors">
          <td class="py-2.5 px-3 lg:px-4 font-medium text-slate-900">
            <div class="flex items-start gap-2">
              <span class="text-base leading-snug shrink-0" aria-hidden="true">${escapeHtml(r.flag)}</span>
              <span>${escapeHtml(r.name)}</span>
            </div>
          </td>
          <td class="py-2.5 px-3 lg:px-4 text-slate-700 break-words">
            ${escapeHtml(r.languagesText)}
          </td>
          <td class="py-2.5 px-3 lg:px-4 text-slate-800 whitespace-nowrap">
            <span class="font-medium">${escapeHtml(r.istDisplay)}</span>${dayBadge}${tzBadge}
          </td>
          <td class="py-2.5 px-3 lg:px-4 text-slate-800 whitespace-nowrap" title="${escapeHtml(r.currencyName)}">
            ${escapeHtml(r.currencyDisplay)}
          </td>
          <td class="py-2.5 px-3 lg:px-4 text-right font-mono font-semibold text-slate-900 whitespace-nowrap tabular-nums">
            ${escapeHtml(r.rateFormatted)}
          </td>
        </tr>
      `);
    }

    els.cards.innerHTML = cardsHtml.join("");
    els.body.innerHTML = tableHtml.join("");
  }

  function setLoading(loading) {
    state.isLoading = loading;
    els.refreshBtn.disabled = loading;
    els.refreshIcon.classList.toggle("animate-spin", loading);
    els.refreshLabel.textContent = loading ? "Refreshing..." : "Refresh";
  }

  function showError(message) {
    if (!message) {
      els.errorBanner.classList.add("hidden");
      els.errorBanner.textContent = "";
      return;
    }
    els.errorBanner.textContent = message;
    els.errorBanner.classList.remove("hidden");
  }

  function updateTimestampDisplay() {
    const nowText = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    const msg = state.rateProviderDate
      ? `Synced at ${nowText} (Rates: ${state.rateProviderDate})`
      : `Synced at ${nowText}`;
    els.lastUpdated.textContent = msg;
  }

  async function loadData(isRefresh = false) {
    if (state.isLoading) return;
    setLoading(true);
    showError("");

    try {
      const countriesPromise =
        state.rawCountries.length > 0 && !isRefresh
          ? Promise.resolve(state.rawCountries)
          : fetch(COUNTRIES_URL, { cache: isRefresh ? "no-store" : "default" }).then((res) => {
              if (!res.ok) throw new Error("Failed to load country list.");
              return res.json();
            });

      const [countries, rateInfo] = await Promise.all([countriesPromise, fetchLiveRates()]);

      state.rawCountries = countries;
      state.ratesInrPerUnit = rateInfo.inrPerUnit;
      state.rateProviderDate = rateInfo.updatedLabel;

      buildRows();
      renderTable();
      updateTimestampDisplay();
    } catch (err) {
      showError(err?.message || "Something went wrong while loading live data. Please try refreshing.");
    } finally {
      setLoading(false);
    }
  }

  // Event listeners
  els.search.addEventListener("input", (e) => {
    state.searchQuery = e.target.value;
    renderTable();
  });

  els.sortSelect.addEventListener("change", (e) => {
    state.sortBy = e.target.value;
    renderTable();
  });

  els.sortHeaderBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const col = btn.getAttribute("data-sort-col");
      const [currentCol, currentDir] = state.sortBy.split("-");
      let nextDir = col === "rate" ? "desc" : "asc";
      if (currentCol === col) {
        nextDir = currentDir === "asc" ? "desc" : "asc";
      }
      state.sortBy = `${col}-${nextDir}`;
      els.sortSelect.value = state.sortBy;
      renderTable();
    });
  });

  els.refreshBtn.addEventListener("click", () => {
    loadData(true);
  });

  // Initial load
  loadData(false);
})();
