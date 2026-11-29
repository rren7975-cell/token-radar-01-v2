// Token Radar dashboard: renders window.TOKEN_RADAR (written by main.ts
// into data.js) as a sortable, filterable board with a per-protocol detail
// view. No network: all data is local, all rendering is in this file.
//
// URL parameters (used for the screenshots, and handy for deep links):
//   ?detail=<slug>   open that protocol's detail view on load
//   ?watchlist=1     start with the watchlist-only filter on

(function () {
  "use strict";

  var DATA = window.TOKEN_RADAR;
  var rows = DATA.rows;

  var state = {
    query: "",
    category: "",
    watchlistOnly: false,
    sortKey: "rank",
    sortDir: 1,
    selectedSlug: null,
  };

  var $ = function (id) { return document.getElementById(id); };

  function esc(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtUsd(value) {
    if (value >= 1e9) return "$" + (value / 1e9).toFixed(2) + "B";
    if (value >= 1e6) return "$" + (value / 1e6).toFixed(1) + "M";
    if (value >= 1e3) return "$" + (value / 1e3).toFixed(1) + "K";
    return "$" + Math.round(value);
  }

  function fmtFull(value) {
    return "$" + Math.round(value).toLocaleString("en-US");
  }

  function fmtPct(value) {
    if (value === null || value === undefined) return "n/a";
    var sign = value > 0 ? "+" : "";
    return sign + value.toFixed(1) + "%";
  }

  function signedLog(points) {
    var sign = points > 0 ? "+" : "";
    return sign + points.toFixed(3) + " log pts";
  }

  function filteredRows() {
    var q = state.query.trim().toLowerCase();
    return rows.filter(function (row) {
      if (state.watchlistOnly && !row.watchlist) return false;
      if (state.category && row.category !== state.category) return false;
      if (q && row.name.toLowerCase().indexOf(q) === -1 && row.slug.indexOf(q) === -1) return false;
      return true;
    });
  }

  function sortedRows(list) {
    var key = state.sortKey;
    var dir = state.sortDir;
    var copy = list.slice();
    copy.sort(function (a, b) {
      var va, vb;
      if (key === "rank") { va = a.rank; vb = b.rank; }
      else if (key === "name") { va = a.name.toLowerCase(); vb = b.name.toLowerCase(); }
      else if (key === "category") { va = (a.category || "").toLowerCase(); vb = (b.category || "").toLowerCase(); }
      else if (key === "chains") { va = a.chains.length; vb = b.chains.length; }
      else if (key === "tvl") { va = a.tvl_usd; vb = b.tvl_usd; }
      else if (key === "change") { va = a.change_7d === null ? -Infinity : a.change_7d; vb = b.change_7d === null ? -Infinity : b.change_7d; }
      else { va = a.implied_value_usd; vb = b.implied_value_usd; }
      if (va < vb) return -1 * dir;
      if (va > vb) return 1 * dir;
      return a.rank - b.rank;
    });
    return copy;
  }

  function renderHeader() {
    $("snapshot-line").textContent =
      "Snapshot " + DATA.as_of + " · floor " + fmtUsd(DATA.floor_usd);
    $("board-line").textContent =
      rows.length + " protocols ranked · " + DATA.model.peers + " tokenized peers fitted";
    var m = DATA.model;
    $("model-line").textContent =
      "Fitted at run time on " + m.peers + " peers: log(mcap) = " +
      m.intercept.toFixed(3) + " + " + m.tvl_coef.toFixed(4) + "·log(TVL) + " +
      m.chain_coef.toFixed(4) + "·log(1 + chains), plus the median category offset and the bounded growth/age adjustments.";
    $("validation-line").textContent = "Held out: " + m.held_out + ".";
  }

  function renderCategories() {
    var select = $("category");
    var cats = [];
    rows.forEach(function (row) {
      if (row.category && cats.indexOf(row.category) === -1) cats.push(row.category);
    });
    cats.sort();
    cats.forEach(function (cat) {
      var opt = document.createElement("option");
      opt.value = cat;
      opt.textContent = cat;
      select.appendChild(opt);
    });
  }

  function renderTop10() {
    var top = rows.slice(0, 10);
    var max = top[0].implied_value_usd;
    $("top10").innerHTML = top.map(function (row) {
      var width = (row.implied_value_usd / max) * 100;
      return (
        '<div class="bar-row' + (row.slug === state.selectedSlug ? " selected" : "") + '" data-slug="' + esc(row.slug) + '">' +
        '<span class="bar-rank">#' + row.rank + "</span>" +
        '<span class="bar-name">' + esc(row.name) + "</span>" +
        '<span class="bar-track"><span class="bar-fill" style="width:' + width.toFixed(1) + '%"></span></span>' +
        '<span class="bar-value">' + fmtUsd(row.implied_value_usd) + "</span>" +
        "</div>"
      );
    }).join("");
  }

  function renderTable() {
    var list = sortedRows(filteredRows());
    $("shown-count").textContent = list.length + " of " + rows.length + " shown";
    $("board-body").innerHTML = list.map(function (row) {
      var change = row.change_7d === null
        ? '<span class="muted">n/a</span>'
        : '<span class="' + (row.change_7d >= 0 ? "pos" : "neg") + '">' + fmtPct(row.change_7d) + "</span>";
      return (
        '<tr data-slug="' + esc(row.slug) + '"' + (row.slug === state.selectedSlug ? ' class="selected"' : "") + ">" +
        '<td class="rank">#' + row.rank + "</td>" +
        "<td class=\"name\">" + esc(row.name) + "</td>" +
        "<td>" + esc(row.category || "—") + "</td>" +
        '<td class="num">' + row.chains.length + "</td>" +
        '<td class="num">' + fmtUsd(row.tvl_usd) + "</td>" +
        "<td class=\"num\">" + change + "</td>" +
        '<td class="num value">' + fmtUsd(row.implied_value_usd) + "</td>" +
        "<td>" + (row.watchlist
          ? '<span class="badge">Watchlist</span>'
          : '<span class="badge off">Below floor</span>') + "</td>" +
        "</tr>"
      );
    }).join("");
    document.querySelectorAll("#board-table th.sortable").forEach(function (th) {
      var arrow = th.querySelector(".arrow");
      arrow.textContent = th.dataset.key === state.sortKey
        ? (state.sortDir === 1 ? " ▲" : " ▼")
        : "";
    });
  }

  function renderDetail() {
    var section = $("detail");
    var row = rows.find(function (r) { return r.slug === state.selectedSlug; });
    if (!row) {
      section.hidden = true;
      return;
    }
    section.hidden = false;
    $("detail-name").textContent = row.name;
    $("detail-rank").textContent = "Rank #" + row.rank + " · " + fmtFull(row.implied_value_usd);
    var b = row.breakdown;
    var catPct = (b.categoryMultiplier - 1) * 100;
    var catSign = catPct >= 0 ? "+" : "";
    var buildRows = [
      ["Base value from TVL (" + fmtUsd(row.tvl_usd) + ")", fmtFull(b.baseValueUsd)],
      ["Chain reach ×" + b.chainMultiplier.toFixed(3) + " (" + row.chains.length + " chain" + (row.chains.length === 1 ? "" : "s") + ")", "×" + b.chainMultiplier.toFixed(3)],
      ["Category offset (" + (row.category || "no category") + ")", catSign + catPct.toFixed(1) + "%"],
      ["7-day growth " + fmtPct(row.change_7d), signedLog(b.growthAdjustment)],
      ["Listed " + (row.listed_at || "date unknown") + " — age adjustment", signedLog(b.ageAdjustment)],
    ];
    $("detail-build").innerHTML =
      buildRows.map(function (pair) {
        return "<tr><td>" + esc(pair[0]) + "</td><td>" + esc(pair[1]) + "</td></tr>";
      }).join("") +
      '<tr class="total"><td>Implied launch value</td><td>' + fmtFull(b.impliedValueUsd) + "</td></tr>";
    var facts = [
      ["TVL", fmtFull(row.tvl_usd)],
      ["7-day change", fmtPct(row.change_7d)],
      ["Chains", row.chains.join(", ")],
      ["Category", row.category || "—"],
      ["First listed", row.listed_at || "unknown"],
      ["Token recorded", "No — records no token"],
      ["Watchlist", row.watchlist ? "Yes" : "No (below the floor)"],
    ];
    $("detail-facts").innerHTML = facts.map(function (pair) {
      return "<dt>" + esc(pair[0]) + "</dt><dd>" + esc(pair[1]) + "</dd>";
    }).join("");
    $("detail-steps").innerHTML = row.farm_steps.map(function (step) {
      return "<li>" + esc(step) + "</li>";
    }).join("");
  }

  function renderAll() {
    renderTop10();
    renderTable();
    renderDetail();
  }

  function selectSlug(slug, scroll) {
    state.selectedSlug = slug;
    renderAll();
    if (scroll) {
      var section = $("detail");
      if (section && !section.hidden) section.scrollIntoView({ block: "start" });
    }
  }

  function setSort(key) {
    if (state.sortKey === key) {
      state.sortDir = -state.sortDir;
    } else {
      state.sortKey = key;
      state.sortDir = key === "name" || key === "category" ? 1 : -1;
      if (key === "rank") state.sortDir = 1;
    }
    var select = $("sort");
    if (select.value !== key && ["rank", "tvl", "change", "chains", "name"].indexOf(key) !== -1) {
      select.value = key;
    }
    renderTable();
  }

  function init() {
    renderHeader();
    renderCategories();

    $("search").addEventListener("input", function (event) {
      state.query = event.target.value;
      renderTable();
    });
    $("category").addEventListener("change", function (event) {
      state.category = event.target.value;
      renderTable();
    });
    $("watchlist-only").addEventListener("change", function (event) {
      state.watchlistOnly = event.target.checked;
      renderTable();
    });
    $("sort").addEventListener("change", function (event) {
      var key = event.target.value;
      state.sortKey = key;
      state.sortDir = key === "rank" || key === "name" ? 1 : -1;
      renderTable();
    });
    document.querySelectorAll("#board-table th.sortable").forEach(function (th) {
      th.addEventListener("click", function () { setSort(th.dataset.key); });
    });
    $("board-body").addEventListener("click", function (event) {
      var tr = event.target.closest("tr[data-slug]");
      if (tr) selectSlug(tr.dataset.slug, true);
    });
    $("top10").addEventListener("click", function (event) {
      var bar = event.target.closest(".bar-row[data-slug]");
      if (bar) selectSlug(bar.dataset.slug, true);
    });
    $("detail-close").addEventListener("click", function () {
      state.selectedSlug = null;
      renderAll();
    });

    var params = new URLSearchParams(window.location.search);
    if (params.get("watchlist") === "1") {
      state.watchlistOnly = true;
      $("watchlist-only").checked = true;
      document.body.classList.add("filtered-mode");
    }
    var detailSlug = params.get("detail");
    if (detailSlug && rows.some(function (r) { return r.slug === detailSlug; })) {
      state.selectedSlug = detailSlug;
      document.body.classList.add("detail-mode");
    }
    renderAll();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
