const legalInss = (() => {
  const carenciaRequired = 180;
  const reference2026 = { floor: 1621, ceiling: 8475.55 };
  const plans = {
    "individual-20": { rate: 0.20, code: "1007" },
    "individual-11": { rate: 0.11, code: "1163" },
    "optional-20": { rate: 0.20, code: "1406" },
    "optional-11": { rate: 0.11, code: "1473" },
  };
  const cents = value => Math.round((value + Number.EPSILON) * 100) / 100;

  function monthIndex(value) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) throw Error("Informe uma competência válida.");
    return Number(value.slice(0, 4)) * 12 + Number(value.slice(5)) - 1;
  }

  function project(data) {
    const { birth, reference, rule, affiliation, plan, floor, ceiling, contributionBase,
      time, carencia, salaryMonths, salaryAverage, target } = data;
    if (!Object.hasOwn(plans, plan)) throw Error("Selecione uma forma de recolhimento.");
    if (!["female", "male"].includes(rule) || !["before-jul-1994", "through-reform", "after-reform"].includes(affiliation)) {
      throw Error("Selecione os requisitos e o período de filiação ao INSS.");
    }
    const nowMonth = monthIndex(reference);
    const birthMonth = monthIndex(birth.slice(0, 7));
    const date = new Date(birth + "T00:00:00Z");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birth) || !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== birth || nowMonth - birthMonth < 16 * 12 || nowMonth - birthMonth > 125 * 12) {
      throw Error("Confira a data de nascimento e a competência. A simulação abrange pessoas a partir de 16 anos.");
    }
    if (nowMonth < monthIndex("2019-11")) {
      throw Error("Use uma competência a partir de novembro de 2019.");
    }
    if (![floor, ceiling].every(Number.isFinite) || floor <= 0 || ceiling < floor) {
      throw Error("Informe o salário mínimo e um teto do INSS igual ou superior a ele.");
    }
    if (![time, carencia, salaryMonths].every(n => Number.isInteger(n) && n >= 0 && n <= nowMonth - birthMonth)
        || salaryMonths > time) {
      throw Error("Confira os meses de contribuição, de carência e os salários informados no histórico.");
    }
    if (salaryMonths && (!Number.isFinite(salaryAverage) || salaryAverage <= 0)) {
      throw Error("Informe a média corrigida dos salários de contribuição já contabilizados.");
    }
    if (target !== null && (!Number.isFinite(target) || target < floor || target > ceiling)) {
      throw Error("A meta de benefício deve ficar entre o salário mínimo e o teto informados.");
    }

    const { rate, code } = plans[plan];
    const simplified = rate === 0.11;
    const base = simplified ? floor : contributionBase;
    if (!Number.isFinite(base) || base < floor || base > ceiling) {
      throw Error("Informe um salário de contribuição entre o mínimo e o teto do INSS.");
    }
    const woman = rule === "female";
    const ageRequired = woman ? 62 : 65;
    const yearsRequired = woman || affiliation !== "after-reform" ? 15 : 20;
    const timeMissing = Math.max(0, yearsRequired * 12 - time);
    const carenciaMissing = Math.max(0, carenciaRequired - carencia);
    const minimumAdditional = Math.max(timeMissing, carenciaMissing);
    const ageMissing = Math.max(0, birthMonth + ageRequired * 12 - nowMonth);
    const futureMonths = Math.max(minimumAdditional, ageMissing);
    const projectedYears = Math.floor((time + futureMonths) / 12);
    const coefficient = (60 + 2 * Math.max(0, projectedYears - (woman ? 15 : 20))) / 100;

    const pastTotal = salaryMonths ? salaryMonths * salaryAverage : 0;
    const countedSalaries = salaryMonths + futureMonths;
    // O divisor mínimo se aplica a benefícios calculados a partir da vigência da Lei 14.331/2022.
    const divisor = affiliation === "before-jul-1994" && nowMonth + futureMonths >= monthIndex("2022-05")
      ? Math.max(108, countedSalaries) : countedSalaries;
    const average = countedSalaries ? (pastTotal + futureMonths * base) / divisor : null;
    const benefit = average === null ? null : cents(Math.min(ceiling, Math.max(floor, average * coefficient)));

    let targetResult = null;
    if (target !== null) {
      if (benefit === null) targetResult = { status: "missing-history" };
      else if (!futureMonths) targetResult = { status: benefit >= target ? "met" : "no-future-months" };
      else if (simplified) targetResult = { status: benefit >= target ? "met" : "fixed-base" };
      else {
        const requiredBase = target <= floor ? floor : Math.max(floor,
          Math.ceil(((target * divisor / coefficient - pastTotal) / futureMonths) * 100 - 1e-7) / 100);
        targetResult = requiredBase > ceiling ? { status: "above-ceiling" }
          : { status: "projected", base: requiredBase, contribution: cents(requiredBase * rate) };
      }
    }

    const retirementIndex = nowMonth + futureMonths;
    const retirementMonth = String(Math.floor(retirementIndex / 12)).padStart(4, "0")
      + "-" + String(retirementIndex % 12 + 1).padStart(2, "0");
    return {
      base, rate, code, contribution: cents(base * rate), ageRequired, yearsRequired,
      carenciaRequired, timeMissing, carenciaMissing, ageMissing, minimumAdditional,
      futureMonths, retirementMonth, divisor, countedSalaries, average, coefficient, benefit, targetResult,
    };
  }

  return { plans, project, reference2026 };
})();
