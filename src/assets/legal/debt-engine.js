const legalDebt = (() => {
  const day = 86_400_000;
  const cpc = "https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2015/lei/l13105compilada.htm#art523";
  const civilCode = "https://www.planalto.gov.br/ccivil_03/leis/2002/l10406compilada.htm#art354";
  const legalRateRule = "https://www.bcb.gov.br/estabilidadefinanceira/exibenormativo?numero=5171&tipo=resolu%C3%A7%C3%A3o+cmn";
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

  function calculate(input) {
    const monthly = input.calculationMode === "drcalc";
    const end = timestamp(monthly ? input.referenceMonth + "-01" : input.end, "A data de atualização");
    const official = input.index;
    const legal = input.legalInterest;
    const interestRate = legal ? 0 : readRate(input.interestRate, "A taxa de juros");
    const interestStart = interestRate || legal ? timestamp(input.interestStart, "O início dos juros") : null;
    const fixedRate = input.method === "fixed" ? readRate(input.fixedRate, "A taxa de correção", true) : 0;
    const officialRates = feed => new Map(feed.values.map(([month, rate]) => [month, rate / 100]));
    assert(input.method !== "official" || official, "O índice oficial precisa ser consultado antes do cálculo.");
    const series = official ? officialRates(official.feed) : input.method === "series" ? readSeries(input.series) : null;
    const legalRates = legal ? officialRates(legal.feed) : null;
    const closedMonths = monthly || Boolean(official && input.monthlyBasis === "closed");
    assert(!monthly || (!legal && !input.include523 && !input.payments.length),
      "O critério mensal DrCalc cobre créditos e juros simples. Para Taxa Legal, abatimentos ou art. 523, use o cálculo por data.");
    assert(input.method !== "series" || input.source, "Identifique o índice ou a fonte das taxas mensais.");
    assert(official?.id !== "selic" || (!legal && interestRate === 0),
      "Ao usar a Selic como fator único, selecione juros de 0% e desmarque a Taxa Legal.");
    const deadline = input.include523 ? timestamp(input.deadline, "O fim do prazo para pagamento voluntário") : null;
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
    assert(credits.every(credit => monthly ? monthNumber(credit.time) <= monthNumber(end) : credit.time <= end),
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
    const requiredRate = (rates, month, metadata) => {
      assert(rates.has(month), metadata
        ? "A fonte de " + metadata.label + " não publicou a competência " + month +
          " no histórico consultado (" + metadata.feed.first + " a " + metadata.feed.last + "). Confira as datas ou o critério mensal."
        : "Falta a taxa de correção da competência " + month + ".");
      return rates.get(month);
    };
    const balance = () => outstanding.capital + outstanding.interest + outstanding.penalty + outstanding.attorneyFee;
    const row = (time, description, details = {}) => {
      assert(Number.isSafeInteger(balance()) && balance() <= 100_000_000_000_000,
        "O saldo excedeu o limite suportado. Confira os valores, as taxas e o período.");
      rows.push({
        date: iso(time), description, original: 0, correction: 0, interest: 0,
        payment: 0, penalty: 0, attorneyFee: 0, balance: balance(), ...details,
      });
    };
    if (monthly) {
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
          const rate = series ? requiredRate(series, key, official) : fixedRate;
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
        outstanding.attorneyFee = totals.attorneyFee = charge;
        row(last, "Art. 523: multa e honorários de 10% cada sobre o saldo no vencimento (" + money(base) + ")", {
          penalty: charge, attorneyFee: charge,
        });
      }
    }
    return {
      original, totals, outstanding, rows, balance: balance(), appliedRates, appliedLegalRates,
      first: iso(first), end: iso(end), monthly, interestRate, interestStart: input.interestStart,
      source: input.source, method: input.method, fixedRate, caseId: input.caseId,
      index: official, legalInterest: legal, closedMonths,
      claimant: input.claimant, defendant: input.defendant, assets: input.assets,
      paymentOrder: input.paymentOrder, deadline: input.include523 ? input.deadline : "",
      assessed: deadline !== null && deadline < end,
    };
  }

  function summary(result) {
    const { original, totals, outstanding } = result;
    return [
      ["Principal lançado", original.principal],
      ["Custas lançadas", original.costs],
      ["Honorários do título lançados", original.fees],
      ["Correção monetária acumulada", totals.correction],
      ["Juros acumulados", totals.interest],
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

  function criteria(result) {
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
      ...(result.monthly ? [["Critério de cálculo", "Mensal (DrCalc), sem pró-rata."]] : []),
      ["Primeiro termo da correção", date(result.first)],
      ["Correção monetária", correction],
      ...(result.source ? [["Fonte do índice ou critério do título", result.source]] : []),
      ["Juros", result.legalInterest
        ? "Taxa Legal do art. 406 do CC, desde " + date(result.interestStart) +
          ". Juros simples sobre o capital corrigido, proporcionais aos dias corridos da competência."
        : result.interestRate
        ? percent(result.interestRate) + " ao mês, simples, desde " + date(result.interestStart) +
          (result.monthly
            ? ". Diferença entre as competências × taxa mensal sobre o capital corrigido de cada crédito. O mês de referência é excluído."
            : ". Mês de 30 dias sobre o capital atualizado na abertura de cada dia.")
        : "Sem juros."],
      ...[result.index, result.legalInterest].filter(Boolean).map(index => [
        "Fonte oficial: " + index.label, index.publisher + " (" + index.code + "). Última competência disponível: " +
        index.feed.last + ". Consulta em " + sourceTime.format(new Date(index.feed.asOf)) + " (Brasília).",
      ]),
      ["Abatimentos", result.paymentOrder === "capital"
        ? "Capital, depois juros, multa e honorários do art. 523."
        : "Juros, depois capital, multa e honorários do art. 523."],
      ["Art. 523", result.deadline
        ? "Fim do prazo em " + date(result.deadline) + ". " + (result.assessed
            ? "Base apurada após os abatimentos até essa data. Encargos sem nova incidência de correção e juros neste cálculo."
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
      ...[result.index, result.legalInterest].filter(Boolean).map(index => [safeText(index.label), safeText(index.source)]),
      ...(result.legalInterest ? [[safeText("Resolução CMN nº 5.171/2024"), safeText(legalRateRule)]] : []),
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
      records.push([], [safeText("Competência"), safeText("Correção mensal (%)")],
        ...Array.from(result.appliedRates, ([month, rate]) => [safeText(month), percentage.format(rate * 100)]));
    }
    if (result.appliedLegalRates.size) {
      records.push([], [safeText("Competência"), safeText("Taxa Legal mensal (%)")],
        ...Array.from(result.appliedLegalRates, ([month, rate]) => [safeText(month), percentage.format(rate * 100)]));
    }
    return "\uFEFF" + records.map(record => record.join(";")).join("\r\n") + "\r\n";
  }

  return { calculate, summary, criteria, identity, csv, money, percent, date, monthDate, cpc, civilCode, legalRateRule };
})();
