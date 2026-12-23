const legalDeadline = (() => {
  const dayMs = 86_400_000;
  const fixed = {
    "01-01": "Confraternização Universal",
    "04-21": "Tiradentes",
    "05-01": "Dia do Trabalho",
    "09-07": "Independência do Brasil",
    "10-12": "Nossa Senhora Aparecida",
    "11-02": "Finados",
    "11-15": "Proclamação da República",
    "11-20": "Dia Nacional de Zumbi e da Consciência Negra",
    // Feriado forense em todo o território nacional (Decreto-Lei nº 8.292/1945).
    "12-08": "Dia da Justiça (feriado forense)",
    "12-25": "Natal",
  };
  const federal = {
    "08-11": "Feriado forense de 11 de agosto",
    "11-01": "Todos os Santos",
  };
  const iso = time => new Date(time).toISOString().slice(0, 10);

  function parseDate(value) {
    if (!/^20\d{2}-\d{2}-\d{2}$/.test(value) || value < "2026-01-01") throw Error("Use datas válidas entre 2026 e 2099 no formato AAAA-MM-DD.");
    const time = Date.parse(value + "T00:00:00Z");
    if (!Number.isFinite(time) || iso(time) !== value) throw Error("Confira as datas do cálculo.");
    return time;
  }

  function easter(year) {
    // Computus gregoriano de Meeus/Jones/Butcher.
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const date = h + l - 7 * m + 114;
    return Date.UTC(year, Math.floor(date / 31) - 1, date % 31 + 1);
  }

  function ranges(value) {
    return value.split(/\r?\n/).map(line => line.trim()).filter(Boolean).map(line => {
      const dates = line.split(/\s+a\s+/i);
      if (dates.length > 2) throw Error("Informe uma data ou intervalo por linha.");
      const first = parseDate(dates[0]);
      const last = parseDate(dates[1] ?? dates[0]);
      if (last < first) throw Error("A data final de um intervalo precisa ser igual ou posterior à inicial.");
      return [first, last];
    });
  }

  function calculate({
    start, days, penal, penalException, calendar = {}, origin = "start",
    electronic = true, closed = "", suspended = "", outages = "",
    publicServiceDate = "", publicServiceSuspends = false,
  }) {
    const startTime = parseDate(start);
    if (!Number.isInteger(days) || days < 1 || days > 366) throw Error("Informe um prazo inteiro de 1 a 366 dias.");
    const closures = ranges(closed);
    const suspensions = ranges(suspended);
    const termOutages = electronic ? ranges(outages) : [];
    const publicServiceDay = publicServiceDate ? parseDate(publicServiceDate) : null;
    const includes = (periods, time) => periods.some(([from, to]) => time >= from && time <= to);
    const easterDates = new Map();
    const startLabels = { start: "Dia do começo excluído", publication: "Data da publicação excluída", availability: "Data de disponibilização no diário eletrônico" };
    if (!Object.hasOwn(startLabels, origin) || (origin === "availability" && !electronic)) {
      throw Error("Selecione um marco inicial compatível com o formato do processo.");
    }
    const rows = [{ date: start, count: null, note: startLabels[origin] }];
    let published = origin !== "availability";
    let count = 0;
    let originalDue;
    const startYear = Number(start.slice(0, 4));

    function dayStatus(time, date) {
      const monthDay = date.slice(5);
      const year = Number(date.slice(0, 4));
      if (!easterDates.has(year)) easterDates.set(year, easter(year));
      const fromEaster = (time - easterDates.get(year)) / dayMs;
      const weekday = new Date(time).getUTCDay();
      const holiday = fixed[monthDay]
        || ({ "-48": "Segunda-feira de Carnaval", "-47": "Terça-feira de Carnaval", "-2": "Paixão de Cristo", "60": "Corpus Christi" })[fromEaster];
      const yearEnd = monthDay >= "12-20" || monthDay <= "01-20";
      const automaticSuspension = yearEnd && (!penal || !penalException);
      const federalHoliday = calendar.federal && (federal[monthDay]
        || ((monthDay >= "12-20" || monthDay <= "01-06") && "Recesso da Justiça Federal")
        || ((fromEaster >= -4 && fromEaster <= 0) && "Semana Santa na Justiça Federal"));

      const publicService = time === publicServiceDay && "Dia do Servidor Público";
      return {
        suspension: (publicService && publicServiceSuspends && "Suspensão · " + publicService)
          || (automaticSuspension && "Suspensão de 20/12 a 20/01")
          || (includes(suspensions, time) && "Suspensão informada"),
        closure: (publicService && !publicServiceSuspends && publicService)
          || holiday || calendar.localHoliday?.(date) || federalHoliday || (includes(closures, time) && "Dia sem expediente informado")
          || (weekday === 0 && "Domingo") || (weekday === 6 && "Sábado"),
      };
    }

    for (let offset = 1; offset <= 1100; offset++) {
      const time = startTime + offset * dayMs;
      const date = iso(time);
      if (date >= "2100-01-01") break;
      const { suspension, closure } = dayStatus(time, date);
      if (!published) {
        published = !closure;
        rows.push({ date, count: null, note: closure || "Publicação legal no primeiro dia útil após a disponibilização" });
        continue;
      }
      const alreadyCounted = count === days;
      const needsBusinessStart = origin !== "start" && count === 0;
      const counted = !alreadyCounted && !suspension && (!closure || (penal && !needsBusinessStart));
      if (counted) count++;
      if (count === days && !originalDue) originalDue = date;
      const outage = count === days && includes(termOutages, time) && "Indisponibilidade oficial do sistema";
      const due = count === days && !suspension && !closure && !outage;
      const reason = [suspension, closure, outage].filter(Boolean).join(" · ");
      const note = due ? "Vencimento" : count === days ? "Prorrogação · " + reason
        : reason || (penal ? "Dia corrido" : "Dia útil");
      rows.push({ date, count: counted ? count : null, note });
      if (due) return { due: date, originalDue, rows, includesOtherYear: startYear !== 2027 || !date.startsWith("2027-") };
    }
    throw Error("O vencimento ultrapassa o intervalo calculável. Confira os períodos informados.");
  }

  return { calculate };
})();
