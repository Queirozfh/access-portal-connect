const legalDebt = (() => {
  const day = 86_400_000;
  const cpc = "https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2015/lei/l13105compilada.htm#art523";
  const civilCode = "https://www.planalto.gov.br/ccivil_03/leis/2002/l10406compilada.htm#art354";
  const legalRateRule = "https://www.bcb.gov.br/estabilidadefinanceira/exibenormativo?numero=5171&tipo=resolu%C3%A7%C3%A3o+cmn";
  const stj1368 = "https://processo.stj.jus.br/repetitivos/temas_repetitivos/pesquisa.jsp?cod_tema_final=1368&cod_tema_inicial=1368&novaConsulta=true&tipo_pesquisa=T";
  const legalStart = Date.UTC(2024, 7, 30);
  const historicalChange = Date.UTC(2003, 0, 11);
  const sourceTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
  const creditLabels = { principal: "Principal", costs: "Custas", fees: "Honorários do título" };
  const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
  const spreadsheetNumber = new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false,
  });
  const percentage = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 8 });
  const money = cents => currency.format(cents / 100);
  const percent = rate => percentage.format(rate * 100) + "%";
  const iso = time => new Date(time).toISOString().slice(0, 10);
  const date = value => value.split("-").reverse().join("/");
  const monthDate = value => value.slice(0, 7).split("-").reverse().join("/");
  const monthNumber = time => {
    const value = new Date(time);
    return value.getUTCFullYear() * 12 + value.getUTCMonth();
  };
  const monthKey = number => iso(Date.UTC(Math.floor(number / 12), number % 12, 1)).slice(0, 7);
  const monthFloor = time => Date.parse(monthKey(monthNumber(time)) + "-01T00:00:00Z");
  const assert = (condition, text) => { if (!condition) throw new Error(text); };

  function timestamp(value, field) {
    const time = Date.parse(value + "T00:00:00Z");
    assert(/^(19|20|21)\d{2}-\d{2}-\d{2}$/.test(value) && Number.isFinite(time) && iso(time) === value,
      field + " precisa ser uma data válida entre 1900 e 2199.");
    return time;
  }

  function decimalText(value, field, isMoney) {
    let number = String(value || "").trim();
    if (isMoney) number = number.replace(/^R\$\s*/, "");
    if (/^-?(?:\d{1,3}(?:\.\d{3})+|\d+),\d+$/.test(number)) {
      number = number.replaceAll(".", "").replace(",", ".");
    } else if (isMoney && /^\d{1,3}(?:\.\d{3})+$/.test(number)) {
      number = number.replaceAll(".", "");
    }
    assert(/^-?\d+(?:\.\d+)?$/.test(number), field + " precisa ser um número válido.");
    return number;
  }

  function cents(value, field) {
    const number = decimalText(value, field, true);
    assert(/^\d+(?:\.\d{1,2})?$/.test(number), field + " deve ter até duas casas decimais.");
    const [whole, fraction = ""] = number.split(".");
    const amount = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
    assert(Number.isSafeInteger(amount) && amount > 0 && amount <= 100_000_000_000_000,
      field + " deve ser maior que zero e de até R$ 1 trilhão.");
    return amount;
  }

  function readRate(value, field, allowNegative = false) {
    const raw = decimalText(value, field, false);
    const number = Number(raw);
    assert((allowNegative ? number > -100 : number >= 0) && number <= 100 &&
      (raw.split(".")[1]?.length ?? 0) <= 8,
      field + (allowNegative ? " deve ser maior que -100% e de até 100%." : " deve estar entre 0% e 100%.") +
        " Use até oito casas decimais.");
    return number / 100;
  }

  function readSeries(value) {
    const series = new Map();
    const lines = String(value || "").trim().split(/\r?\n/).filter(line => line.trim());
    assert(lines.length > 0 && lines.length <= 3600, "Informe as competências da série mensal.");
    for (const [index, line] of lines.entries()) {
      const match = line.trim().match(/^((?:19|20|21)\d{2}-(?:0[1-9]|1[0-2]))\s*;\s*([^;]+)$/);
      assert(match, "Use AAAA-MM;taxa na linha " + (index + 1) + " do índice.");
      const [, month, value] = match;
      assert(!series.has(month), "A competência " + month + " está repetida no índice.");
      series.set(month, readRate(value, "Taxa de " + month, true));
    }
    return series;
  }

  function monthlyInterestConfig(config, label) {
    const type = config.type || "simple";
    assert(["simple", "compound", "historical", "stj"].includes(type), "Selecione o tipo de " + label + ".");
    const rate = ["simple", "compound"].includes(type) ? readRate(config.rate || "0", "A taxa de " + label) : 0;
    const start = config.start ? timestamp(config.start, "O início de " + label) : null;
    return { type, rate, start, annual: config.period === "annual", prorata: config.prorata, active: rate > 0 || type === "historical" || type === "stj" };
  }

  function forMonths(start, end, visit) {
    while (start < end) {
      const base = monthFloor(start);
      const nextMonth = Date.parse(monthKey(monthNumber(base) + 1) + "-01T00:00:00Z");
      const next = Math.min(end, nextMonth);
      visit(iso(base).slice(0, 7), (next - start) / (nextMonth - base));
      start = next;
    }
  }

  function monthlyInterestFactor(rule, start, end, statutoryRate) {
    if (!rule.active || start >= end) return 0;
    if (rule.type === "historical" || rule.type === "stj") {
      let factor = 0;
      if (rule.type === "historical") {
        forMonths(start, Math.min(end, historicalChange), (_, fraction) => { factor += 0.06 / 12 * fraction; });
        forMonths(Math.max(start, historicalChange), Math.min(end, legalStart), (_, fraction) => { factor += 0.12 / 12 * fraction; });
      }
      forMonths(Math.max(start, legalStart), end, (key, fraction) => { factor += statutoryRate(key) * fraction; });
      return factor;
    }
    let periods = monthNumber(end) - monthNumber(start);
    if (rule.prorata) {
      periods = 0;
      forMonths(start, end, (_, fraction) => { periods += fraction; });
    }
    if (rule.annual) periods /= 12;
    return rule.type === "compound" ? Math.expm1(Math.log1p(rule.rate) * periods) : rule.rate * periods;
  }

  function calculate(input) {
    const monthly = input.calculationMode === "monthly";
    const end = timestamp(monthly ? input.referenceMonth + "-01" : input.end, "A data de atualização");
    const official = input.index;
    const legal = input.legalInterest;
    const advanced = monthly ? input.monthlyCharges : null;
    const compensatory = advanced && monthlyInterestConfig(advanced.compensatory, "juros compensatórios");
    const moratory = advanced && monthlyInterestConfig(advanced.moratory, "juros moratórios");
    const tema = moratory?.type === "stj";
    const statutory = tema || compensatory?.type === "historical" || moratory?.type === "historical";
    const interestRate = legal || advanced ? 0 : readRate(input.interestRate, "A taxa de juros");
    const interestStart = interestRate || legal ? timestamp(input.interestStart, "O início dos juros") : null;
    const fixedRate = input.method === "fixed" ? readRate(input.fixedRate, "A taxa de correção", true) : 0;
    const officialRates = feed => new Map(feed.values.map(([month, rate]) => [month, rate / 100]));
    assert(input.method !== "official" || official, "O índice oficial precisa ser consultado antes do cálculo.");
    const series = official ? officialRates(official.feed) : input.method === "series" ? readSeries(input.series) : null;
    const reference = Boolean(monthly && official?.hasReference && input.referenceSource === "reference");
    if (reference) assert(official.feed.reference, "Tabela mensal indisponível. Atualize a página ou selecione a série oficial.");
    const legalRates = legal ? officialRates(legal.feed) : null;
    const statutoryRates = input.statutoryIndex ? officialRates(input.statutoryIndex.feed) : null;
    const selicRates = input.historicalSelic ? officialRates(input.historicalSelic.feed) : null;
    const closedMonths = monthly || Boolean(official && input.monthlyBasis === "closed");
    assert(!monthly || (!legal && !input.payments.length),
      "Para Taxa Legal no critério do Hub ou para abatimentos, use o cálculo por data.");
    assert(!tema || (official?.id === "ipca" && !compensatory.active && !advanced.moratoryOnCompensatory),
      "Para o Tema 1368, selecione IPCA e deixe os juros compensatórios desativados. A Selic anterior à Taxa Legal já inclui correção e juros de mora.");
    assert(!statutory || statutoryRates, "A série oficial da Taxa Legal precisa ser consultada.");
    assert(input.method !== "series" || input.source, "Identifique o índice ou a fonte das taxas mensais.");
    assert(official?.id !== "selic" || (!legal && interestRate === 0 && !compensatory?.active && !moratory?.active),
      "Ao usar a Selic como fator único, selecione juros de 0% e desmarque a Taxa Legal.");
    const article = input.article523 || (input.include523 ? "both" : "none");
    assert(["none", "both", "fine"].includes(article), "Selecione os encargos do art. 523.");
    assert(!monthly || advanced || article === "none", "Configure os encargos no formulário do critério mensal.");
    const deadline = article !== "none" ? timestamp(input.deadline, "O fim do prazo para pagamento voluntário") : null;
    assert(input.credits.length > 0, "Adicione ao menos um valor a atualizar.");
    assert(input.credits.length + input.payments.length <= 250, "O cálculo aceita até 250 lançamentos.");
    const credits = input.credits.map((item, index) => {
      assert(Object.hasOwn(creditLabels, item.kind), "Selecione a natureza do crédito " + (index + 1) + ".");
      return {
        time: timestamp(item.date, "A data do crédito " + (index + 1)),
        type: "credit", kind: item.kind,
        label: creditLabels[item.kind] + (item.note ? " - " + item.note : ""),
        amount: cents(item.value, "O valor do crédito " + (index + 1)),
      };
    });
    const first = Math.min(...credits.map(credit => credit.time));
    assert(advanced || credits.every(credit => monthly ? monthNumber(credit.time) <= monthNumber(end) : credit.time <= end),
      "Há crédito com data posterior à atualização.");
    assert(!official || first >= Date.UTC(1994, 6, 1),
      "Use os índices automáticos apenas para valores em reais com data-base a partir de julho de 1994.");
    assert(!legal || Math.max(first, interestStart) >= Date.UTC(2024, 7, 30),
      "A Taxa Legal desta ferramenta se aplica a partir de 30/08/2024. Separe o período anterior conforme o título.");
    assert(deadline === null || deadline >= first, "O fim do prazo do art. 523 deve ser igual ou posterior ao primeiro crédito.");
    const payments = input.payments.map((item, index) => {
      const time = timestamp(item.date, "A data do abatimento " + (index + 1));
      assert(time >= first && time <= end, "O abatimento " + (index + 1) + " está fora do período do cálculo.");
      return {
        time, type: "payment", label: item.note || "Pagamento parcial / desconto",
        amount: cents(item.value, "O valor do abatimento " + (index + 1)),
      };
    });
    // Same-day credits and payments precede the charge assessment. A reporting date
    // equal to the deadline itself does not yet elapse the voluntary payment period.
    const events = [...credits, ...payments];
    if (deadline !== null && deadline < end) events.push({ time: deadline, type: "charges" });
    events.push({ time: end, type: "end" });
    events.sort((a, b) => a.time - b.time);

    const original = { principal: 0, costs: 0, fees: 0 };
    const totals = { correction: 0, interest: 0, payments: 0, excess: 0, penalty: 0, attorneyFee: 0 };
    const outstanding = { capital: 0, interest: 0, penalty: 0, attorneyFee: 0 };
    const rows = [];
    const appliedRates = new Map();
    const appliedLegalRates = new Map();
    const temporal = advanced ? {
      compensatory, moratory, moratoryOnCompensatory: advanced.moratoryOnCompensatory,
      fine: 0, fee: 0, fineBase: 0, feeBase: 0, upcoming: 0, compensatoryTotal: 0, moratoryTotal: 0,
      fineRate: readRate(advanced.fineRate || "0", "O percentual da multa"),
      feeRate: advanced.feeMode === "percent" ? readRate(advanced.feeValue || "0", "O percentual dos honorários") : 0,
      fixedFee: advanced.feeMode === "fixed" && !/^0*(?:[,.]0{1,2})?$/.test(advanced.feeValue || "")
        ? cents(advanced.feeValue, "O valor fixo dos honorários") : 0,
      fineOnCompensatory: advanced.fineOnCompensatory, fineOnMoratory: advanced.fineOnMoratory,
      fineOnUpcoming: advanced.fineOnUpcoming, feeOnFine: advanced.feeOnFine,
      selicRates: new Map(),
    } : null;
    const requiredRate = (rates, month, metadata) => {
      assert(rates.has(month), metadata
        ? "A fonte de " + metadata.label + " não publicou a competência " + month +
          " no histórico consultado (" + metadata.feed.first + " a " + metadata.feed.last + "). Confira as datas ou o critério mensal."
        : "Falta a taxa de correção da competência " + month + ".");
      return rates.get(month);
    };
    const correctionRate = month => {
      if (!series) return fixedRate;
      const base = requiredRate(series, month, official);
      if (!reference || !Object.hasOwn(official.feed.reference, month)) return base;
      const value = official.feed.reference[month];
      assert(Number.isFinite(value) && value > -100 && value <= 100,
        "Sem referência mensal validada para " + month + ". Selecione a série oficial ou confira o período.");
      return value / 100;
    };
    const balance = () => outstanding.capital + outstanding.interest + outstanding.penalty + outstanding.attorneyFee +
      (temporal ? temporal.fine + temporal.fee : 0);
    const row = (time, description, details = {}) => {
      assert(Number.isSafeInteger(balance()) && balance() <= 100_000_000_000_000,
        "O saldo excedeu o limite suportado. Confira os valores, as taxas e o período.");
      rows.push({
        date: iso(time), description, original: 0, correction: 0, interest: 0,
        payment: 0, penalty: 0, attorneyFee: 0, balance: balance(), ...details,
      });
    };
    if (advanced) {
      const reportDate = Date.parse(monthKey(monthNumber(end) + 1) + "-01T00:00:00Z") - day;
      const statutoryRate = (key, record) => {
        const rate = requiredRate(statutoryRates, key, input.statutoryIndex);
        if (record) appliedLegalRates.set(key, rate);
        return rate;
      };
      function updateCredit(credit, cutoff, record) {
        let factor = 1;
        const startMora = Math.max(credit.time, moratory.start ?? credit.time);
        const ordinary = (key, fraction) => {
          const rate = correctionRate(key);
          if (series && record) appliedRates.set(key, rate);
          factor *= (1 + rate) ** fraction;
        };
        const correctionStart = monthFloor(credit.time);
        const correctionEnd = monthFloor(cutoff);
        if (tema && startMora < Math.min(correctionEnd, legalStart)) {
          forMonths(correctionStart, startMora, ordinary);
          assert(selicRates, "Consulte a Selic histórica para o Tema 1368.");
          forMonths(startMora, Math.min(correctionEnd, legalStart), (key, fraction) => {
            const rate = requiredRate(selicRates, key, input.historicalSelic);
            if (record) temporal.selicRates.set(key, rate);
            factor *= (1 + rate) ** fraction;
          });
          forMonths(legalStart, correctionEnd, ordinary);
        } else {
          forMonths(correctionStart, correctionEnd, ordinary);
        }
        const capital = Math.round(credit.amount * factor);
        const getInterest = (rule, dateStart, base) => Math.round(base *
          monthlyInterestFactor(rule, dateStart, cutoff, key => statutoryRate(key, record)));
        const comp = getInterest(compensatory, Math.max(credit.time, compensatory.start ?? credit.time), capital);
        const mora = getInterest(moratory, startMora, capital + (advanced.moratoryOnCompensatory ? comp : 0));
        return { capital, comp, mora };
      }
      const matured = credits.filter(credit => credit.time <= reportDate).sort((a, b) => a.time - b.time);
      temporal.upcoming = credits.filter(credit => credit.time > reportDate).reduce((sum, credit) => sum + credit.amount, 0);
      for (const credit of matured) {
        original[credit.kind] += credit.amount;
        outstanding.capital += credit.amount;
        row(credit.time, credit.label, { original: credit.amount });
      }
      for (const credit of matured) {
        const { capital, comp, mora } = updateCredit(credit, end, true);
        const correction = capital - credit.amount;
        outstanding.capital += correction;
        outstanding.interest += comp + mora;
        totals.correction += correction;
        totals.interest += comp + mora;
        temporal.compensatoryTotal += comp;
        temporal.moratoryTotal += mora;
        row(reportDate, "Atualização de " + credit.label + " (compensatórios " + money(comp) + " · moratórios " + money(mora) + ")",
          { correction, interest: comp + mora });
      }
      temporal.fineBase = outstanding.capital + (temporal.fineOnUpcoming ? temporal.upcoming : 0) +
        (temporal.fineOnCompensatory ? temporal.compensatoryTotal : 0) + (temporal.fineOnMoratory ? temporal.moratoryTotal : 0);
      temporal.feeBase = outstanding.capital + outstanding.interest;
      temporal.fine = Math.round(temporal.fineBase * temporal.fineRate);
      temporal.feeBase += temporal.feeOnFine ? temporal.fine : 0;
      temporal.fee = temporal.fixedFee + Math.round(temporal.feeBase * temporal.feeRate);
      if (temporal.fine || temporal.fee) {
        row(reportDate, "Multa informada " + money(temporal.fine) + " · honorários informados " + money(temporal.fee),
          { contractualFine: temporal.fine, contractualFee: temporal.fee });
      }
      if (deadline !== null && deadline < end) {
        const base = matured.filter(credit => credit.time <= deadline).reduce((sum, credit) => {
          const { capital, comp, mora } = updateCredit(credit, deadline, false);
          return sum + capital + comp + mora;
        }, 0);
        outstanding.penalty = totals.penalty = Math.round(base / 10);
        outstanding.attorneyFee = totals.attorneyFee = article === "both" ? totals.penalty : 0;
        row(reportDate, "Art. 523: encargos apurados em " + date(iso(deadline)) + " sobre " + money(base),
          { penalty: totals.penalty, attorneyFee: totals.attorneyFee });
      }
    } else if (monthly) {
      const reference = monthNumber(end);
      const nextMonth = new Date(end);
      nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
      const reportDate = nextMonth.getTime() - day;
      for (const credit of credits.sort((a, b) => a.time - b.time)) {
        original[credit.kind] += credit.amount;
        outstanding.capital += credit.amount;
        row(credit.time, credit.label, { original: credit.amount });
      }
      for (const credit of credits) {
        let factor = 1;
        for (let month = monthNumber(credit.time); month < reference; month++) {
          const key = monthKey(month);
          const rate = correctionRate(key);
          if (series) appliedRates.set(key, rate);
          factor *= 1 + rate;
        }
        const capital = Math.round(credit.amount * factor);
        const months = interestStart === null ? 0
          : Math.max(0, reference - monthNumber(Math.max(credit.time, interestStart)));
        const correction = capital - credit.amount;
        const interest = Math.round(capital * interestRate * months);
        outstanding.capital += correction;
        outstanding.interest += interest;
        totals.correction += correction;
        totals.interest += interest;
        row(reportDate, "Atualização de " + credit.label + " (" +
          date(iso(credit.time)) + "; " + months + " mês(es) de juros)", { correction, interest });
      }
    }
    let last = first;
    for (const event of monthly ? [] : events) {
      while (last < event.time && (outstanding.capital > 0 || (legal && outstanding.interest > 0))) {
        const start = new Date(last);
        const nextMonth = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1);
        const calendarDays = (nextMonth - Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), 1)) / day;
        const month = iso(last).slice(0, 7);
        const next = Math.min(event.time, series || legalRates ? nextMonth : event.time,
          interestStart !== null && last < interestStart ? interestStart : event.time);
        let rate = fixedRate;
        let denominator = 30;
        if (series && (!closedMonths || next === nextMonth)) {
          rate = requiredRate(series, month, official);
          denominator = calendarDays;
          appliedRates.set(month, rate);
        }
        const days = (next - last) / day;
        const startCapital = outstanding.capital;
        const logDaily = closedMonths ? 0 : Math.log1p(rate) / denominator;
        const factor = closedMonths ? 1 + rate : Math.exp(logDaily * days);
        const corrected = Math.round(startCapital * factor);
        // Sum the corrected daily principal over [last, next), without
        // adding accrued interest to the base of the following day.
        const dailySum = logDaily ? Math.expm1(logDaily * days) / Math.expm1(logDaily) : days;
        let interest = 0;
        let legalRate;
        if (interestStart !== null && last >= interestStart) {
          if (legalRates && startCapital > 0) {
            legalRate = requiredRate(legalRates, month, legal);
            appliedLegalRates.set(month, legalRate);
            interest = Math.round(corrected * legalRate * days / calendarDays);
          } else if (!legalRates) {
            interest = Math.round(startCapital * dailySum * interestRate / 30);
          }
        }
        // Monetary correction preserves the value of accrued legal interest.
        // Only the corrected principal accrues additional interest.
        const correctedInterest = legal ? Math.round(outstanding.interest * factor) : outstanding.interest;
        const correction = corrected - startCapital + (correctedInterest - outstanding.interest);
        outstanding.capital = corrected;
        outstanding.interest = correctedInterest + interest;
        totals.correction += correction;
        totals.interest += interest;
        const correctionNote = closedMonths && next !== nextMonth
          ? "sem aplicação da taxa no intervalo" : "correção de " + percent(rate) + " ao mês";
        row(next, "Atualização de " + date(iso(last)) + " a " + date(iso(next)) +
          " (" + days + " d; " + correctionNote +
          (legalRate === undefined ? "" : "; Taxa Legal de " + percent(legalRate) + " ao mês") + ")",
          { correction, interest });
        last = next;
      }
      last = event.time;
      if (event.type === "credit") {
        original[event.kind] += event.amount;
        outstanding.capital += event.amount;
        row(last, event.label, { original: event.amount });
      }
      if (event.type === "payment") {
        let remainder = event.amount;
        const order = input.paymentOrder === "capital"
          ? ["capital", "interest", "penalty", "attorneyFee"]
          : ["interest", "capital", "penalty", "attorneyFee"];
        const allocations = {};
        for (const bucket of order) {
          const allocated = Math.min(remainder, outstanding[bucket]);
          outstanding[bucket] -= allocated;
          remainder -= allocated;
          allocations[bucket] = allocated;
        }
        const payment = event.amount - remainder;
        totals.payments += payment;
        totals.excess += remainder;
        row(last, event.label, { payment, informedPayment: event.amount, excess: remainder, allocations });
      }
      if (event.type === "charges") {
        const base = outstanding.capital + outstanding.interest;
        const charge = Math.round(base / 10);
        outstanding.penalty = totals.penalty = charge;
        outstanding.attorneyFee = totals.attorneyFee = article === "both" ? charge : 0;
        row(last, "Art. 523: " + (article === "both" ? "multa e honorários de 10% cada" : "multa de 10%") +
          " sobre o saldo no vencimento (" + money(base) + ")", {
          penalty: charge, attorneyFee: totals.attorneyFee,
        });
      }
    }
    return {
      original, totals, outstanding, rows, balance: balance(), appliedRates, appliedLegalRates,
      reference, officialRates: reference ? series : null,
      first: iso(first), end: iso(end), monthly, interestRate, interestStart: input.interestStart,
      source: input.source, method: input.method, fixedRate, caseId: input.caseId,
      index: official, legalInterest: legal, closedMonths, temporal, article,
      statutoryIndex: input.statutoryIndex, historicalSelic: input.historicalSelic,
      claimant: input.claimant, defendant: input.defendant, assets: input.assets,
      paymentOrder: input.paymentOrder, deadline: deadline === null ? "" : input.deadline,
      assessed: deadline !== null && deadline < end,
    };
  }

  function summary(result) {
    const { original, totals, outstanding, temporal } = result;
    return [
      ["Principal lançado", original.principal],
      ["Custas lançadas", original.costs],
      ["Honorários do título lançados", original.fees],
      ["Correção monetária acumulada", totals.correction],
      ["Juros acumulados", totals.interest],
      ...(temporal ? [
        ["Juros compensatórios", temporal.compensatoryTotal],
        ["Juros moratórios", temporal.moratoryTotal],
        ["Parcelas a vencer", temporal.upcoming],
        ["Multa informada", temporal.fine],
        ["Honorários informados", temporal.fee],
      ] : []),
      ["Multa do art. 523 lançada", totals.penalty],
      ["Honorários do art. 523 lançados", totals.attorneyFee],
      ["Abatimentos aplicados", totals.payments ? -totals.payments : 0],
      ...(totals.excess ? [["Excedente pago sem compensação", totals.excess]] : []),
      ["Capital atualizado em aberto", outstanding.capital],
      ["Juros em aberto", outstanding.interest],
      ["Encargos do art. 523 em aberto", outstanding.penalty + outstanding.attorneyFee],
      ["Saldo atualizado", result.balance],
    ];
  }

  function describeInterest(rule) {
    if (!rule.active) return "Sem incidência.";
    const start = rule.start === null ? "Desde o vencimento de cada crédito." : "A partir de " + date(iso(rule.start)) + ", respeitado o vencimento.";
    if (rule.type === "historical") {
      return "Critério informado de 6% a.a. até 10/01/2003, 12% a.a. de 11/01/2003 a 29/08/2024 e Taxa Legal oficial a partir de 30/08/2024. Juros simples por fração da competência. " + start;
    }
    if (rule.type === "stj") {
      return "Tema 1368/STJ. Selic como fator único no período de mora anterior a 30/08/2024, incorporada à atualização. A partir de 30/08/2024, IPCA e Taxa Legal oficial proporcional aos dias da competência. " + start;
    }
    return percent(rule.rate) + (rule.annual ? " ao ano" : " ao mês") +
      (rule.type === "compound" ? ", compostos. " : ", simples. ") +
      (rule.prorata ? "Pró-rata pelos dias da competência. " : "Diferença entre as competências. ") + start;
  }

  const sources = result => [result.index, result.legalInterest, result.statutoryIndex, result.historicalSelic].filter(Boolean);

  function criteria(result) {
    const { temporal } = result;
    const correction = result.monthly
      ? result.method === "none" ? "Sem correção monetária."
        : (result.index?.label ?? (result.method === "fixed" ? "Taxa fixa de " + percent(result.fixedRate) + " ao mês" : "Série mensal informada")) +
          ". Fatores acumulados desde a competência de cada crédito até o mês anterior à referência."
      : result.index
      ? result.index.label + ". " + (result.closedMonths
        ? "Taxas por competência fechada, aplicadas na virada do mês. A competência da data final é excluída."
        : "Taxas proporcionais pelos dias corridos da competência, inclusive no mês final usado.")
      : result.method === "series"
      ? "Série mensal informada. Fatores compostos, com proporcionalidade pelos dias de cada competência."
      : result.method === "fixed"
        ? "Taxa fixa de " + percent(result.fixedRate) + " ao mês. Fator composto com mês de 30 dias."
        : "Sem correção monetária.";
    return [
      result.monthly ? ["Mês de referência", monthDate(result.end)] : ["Data de atualização", date(result.end)],
      ...(result.monthly ? [["Critério de cálculo", temporal &&
        [temporal.compensatory, temporal.moratory].some(rule => rule.active && (rule.prorata || rule.type === "stj" || rule.type === "historical"))
        ? "Mensal, com apropriação proporcional nos juros indicados abaixo."
        : "Mensal, sem pró-rata."]] : []),
      ["Primeiro termo da correção", date(result.first)],
      ["Correção monetária", correction],
      ...(result.reference ? [["Série de correção", "Tabela mensal de referência. " +
        Array.from(result.appliedRates).filter(([month, rate]) => result.officialRates.get(month) !== rate).length +
        " competência(s) com taxa diferente da série oficial. Histórico conferido até 11/2026. Compare as colunas de taxas." +
        (["selic", "cdi"].includes(result.index.id)
          ? " A partir de 12/2026, fatores diários do SGS " + (result.index.id === "selic" ? "11" : "12") + " acumulados e arredondados a seis casas percentuais." : "")]]
        : result.monthly && result.index?.hasReference ? [["Série de correção", "Série oficial sem ajustes."]] : []),
      ...(result.source ? [["Fonte do índice ou critério do título", result.source]] : []),
      ...(temporal ? [
        ["Juros compensatórios", describeInterest(temporal.compensatory)],
        ["Juros moratórios", describeInterest(temporal.moratory)],
        ["Base dos juros moratórios", temporal.moratoryOnCompensatory
          ? "Capital corrigido mais os juros compensatórios apurados no mesmo crédito." : "Capital corrigido."],
        ["Multa informada", percent(temporal.fineRate) + " sobre " + money(temporal.fineBase) + ". Base: capital corrigido" +
          (temporal.fineOnCompensatory ? " + juros compensatórios" : "") +
          (temporal.fineOnMoratory ? " + juros moratórios" : "") +
          (temporal.fineOnUpcoming ? " + parcelas a vencer pelo valor nominal" : "") + "."],
        ["Honorários informados", temporal.fixedFee ? money(temporal.fixedFee) + " em valor fixo."
          : percent(temporal.feeRate) + " sobre " + money(temporal.feeBase) + ". Base: capital corrigido + juros" +
            (temporal.feeOnFine ? " + multa informada." : ".")],
        ...(temporal.moratory.type === "stj" ? [["Referência do Tema 1368", stj1368]] : []),
      ] : [["Juros", result.legalInterest
        ? "Taxa Legal do art. 406 do CC, desde " + date(result.interestStart) +
          ". Juros simples sobre o capital corrigido, proporcionais aos dias corridos da competência."
        : result.interestRate
        ? percent(result.interestRate) + " ao mês, simples, desde " + date(result.interestStart) +
          (result.monthly
            ? ". Diferença entre as competências × taxa mensal sobre o capital corrigido de cada crédito. O mês de referência é excluído."
            : ". Mês de 30 dias sobre o capital atualizado na abertura de cada dia.")
        : "Sem juros."]]),
      ...sources(result).map(index => [
        "Fonte oficial: " + index.label, index.publisher + " (" + index.code + "). Última competência disponível: " +
        index.feed.last + ". Consulta em " + sourceTime.format(new Date(index.feed.asOf)) + " (Brasília).",
      ]),
      ["Abatimentos", result.monthly ? "Para pagamentos e descontos com data, use o critério do Hub." : result.paymentOrder === "capital"
        ? "Capital, depois juros, multa e honorários do art. 523."
        : "Juros, depois capital, multa e honorários do art. 523."],
      ["Art. 523", result.deadline
        ? (result.article === "both" ? "Multa e honorários de 10% cada. " : "Multa de 10%. ") +
          "Fim do prazo em " + date(result.deadline) + ". " + (result.assessed
            ? "Base apurada no vencimento. Encargos sem nova incidência de correção e juros neste cálculo."
            : "Encargos ainda não lançados na data da atualização.")
        : "Encargos não selecionados."],
      ["Arredondamento", result.monthly
        ? "Capital corrigido e juros arredondados a centavos por crédito, após acumular os fatores mensais."
        : "Centavos por intervalo de atualização ou evento. Os créditos entram pelo valor informado e os abatimentos reduzem o saldo na sua data."],
    ];
  }

  function identity(result) {
    return [["Processo ou referência", result.caseId], ["Exequente", result.claimant],
      ["Executado", result.defendant], ["Bens indicados", result.assets]].filter(([, value]) => value);
  }

  function csv(result) {
    const safeText = value => {
      const text = String(value ?? "");
      const escaped = /^[\p{White_Space}\p{Cc}\p{Cf}]*[=+\-@]/u.test(text) ? "'" + text : text;
      return '"' + escaped.replaceAll('"', '""') + '"';
    };
    const number = amount => spreadsheetNumber.format(amount / 100);
    const records = [
      [safeText("Memória de cálculo judicial")],
      ...identity(result).concat(criteria(result)).map(pair => pair.map(safeText)),
      [safeText("Referências normativas"), safeText(cpc), safeText(civilCode)],
      ...sources(result).map(index => [safeText(index.label), safeText(index.source)]),
      ...(result.legalInterest || result.statutoryIndex ? [[safeText("Resolução CMN nº 5.171/2024"), safeText(legalRateRule)]] : []),
      [],
      [safeText("Composição do saldo"), safeText("Valor (R$)")],
      ...summary(result).map(([label, amount]) => [safeText(label), number(amount)]),
      [],
      ["Data", "Evento", "Crédito", "Correção", "Juros", "Pagamento informado", "Abatido",
        "Excedente", "Abatido em capital", "Abatido em juros", "Abatido em multa", "Abatido em honorários do art. 523",
        "Multa do art. 523", "Honorários do art. 523", "Saldo"].map(safeText),
      ...result.rows.map(row => [
        safeText(date(row.date)), safeText(row.description),
        ...[row.original, row.correction, row.interest, row.informedPayment || 0, row.payment, row.excess || 0,
          row.allocations?.capital || 0, row.allocations?.interest || 0, row.allocations?.penalty || 0,
          row.allocations?.attorneyFee || 0, row.penalty, row.attorneyFee, row.balance].map(number),
      ]),
    ];
    if (result.appliedRates.size) {
      records.push([], [safeText("Competência"), safeText("Correção mensal (%)"),
        ...(result.reference ? [safeText("Série oficial (%)")] : [])],
        ...Array.from(result.appliedRates, ([month, rate]) => [safeText(month), percentage.format(rate * 100),
          ...(result.reference ? [percentage.format(result.officialRates.get(month) * 100)] : [])]));
    }
    if (result.appliedLegalRates.size) {
      records.push([], [safeText("Competência"), safeText("Taxa Legal mensal (%)")],
        ...Array.from(result.appliedLegalRates, ([month, rate]) => [safeText(month), percentage.format(rate * 100)]));
    }
    if (result.temporal?.selicRates.size) {
      records.push([], [safeText("Competência"), safeText("Selic anterior à Taxa Legal (%)")],
        ...Array.from(result.temporal.selicRates, ([month, rate]) => [safeText(month), percentage.format(rate * 100)]));
    }
    return "\uFEFF" + records.map(record => record.join(";")).join("\r\n") + "\r\n";
  }

  return { calculate, summary, criteria, identity, csv, sources, money, percent, date, monthDate, cpc, civilCode, legalRateRule };
})();
