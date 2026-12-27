const legalDeadlineCalendars = (() => {
  const states = [
    ["AC","Acre"], ["AL","Alagoas"], ["AP","Amapá"], ["AM","Amazonas"], ["BA","Bahia"],
    ["CE","Ceará"], ["DF","Distrito Federal"], ["ES","Espírito Santo"], ["GO","Goiás"],
    ["MA","Maranhão"], ["MT","Mato Grosso"], ["MS","Mato Grosso do Sul"], ["MG","Minas Gerais"],
    ["PA","Pará"], ["PB","Paraíba"], ["PR","Paraná"], ["PE","Pernambuco"], ["PI","Piauí"],
    ["RJ","Rio de Janeiro"], ["RN","Rio Grande do Norte"], ["RS","Rio Grande do Sul"],
    ["RO","Rondônia"], ["RR","Roraima"], ["SC","Santa Catarina"], ["SP","São Paulo"],
    ["SE","Sergipe"], ["TO","Tocantins"],
  ];
  const federalRegions = [
    "AC AM AP BA DF GO MA MT PA PI RO RR TO", "ES RJ", "MS SP", "PR RS SC",
    "AL CE PB PE RN SE", "MG",
  ];
  const laborRegions = [
    "RJ", "SP", "MG", "RS", "BA", "PE", "CE", "AP PA", "PR", "DF TO", "AM RR", "SC",
    "PB", "AC RO", "SP", "MA", "ES", "GO", "AL", "SE", "RN", "PI", "MT", "MS",
  ];
  const superior = ["STF", "STJ", "TST"];

  // Feriados municipais de um dia identificados pelo nome no calendário eletrônico do TJCE.
  const tjce2027 = {
    "Abaiara": ["09-29", "11-24"],
    "Acarape": ["09-16"],
    "Acaraú": ["01-20", "07-31"],
    "Acopiara": ["05-29", "06-24", "07-15", "09-28", "10-04"],
    "Aiuaba": ["08-15", "09-15"],
    "Amontada": ["02-05", "07-11", "12-07"],
    "Aquiraz": ["02-13", "08-15"],
    "Aracati": ["01-20", "10-07", "10-25", "11-02"],
    "Aracoiaba": ["08-16", "09-15", "11-27", "12-08"],
    "Ararendá": ["07-19"],
    "Araripe": ["06-13", "08-03", "11-05", "11-20"],
    "Assaré": ["03-05", "07-19", "09-15"],
    "Aurora": ["06-24", "06-27", "11-10"],
    "Barbalha": ["06-13", "08-17", "12-08"],
    "Barreira": ["11-30"],
    "Barro": ["06-13", "11-22"],
    "Baturité": ["04-14", "08-10", "08-12", "08-15", "12-13"],
    "Bela Cruz": ["02-23", "12-08"],
    "Boa Viagem": ["10-31", "11-21"],
    "Brejo Santo": ["06-09", "10-04"],
    "Camocim": ["06-29", "07-29", "08-29", "09-29", "10-04"],
    "Campos Sales": ["07-29", "09-01"],
    "Canindé": ["07-16", "07-29", "10-04"],
    "Capistrano": ["12-08"],
    "Caridade": ["01-25", "06-13", "08-06"],
    "Cariré": ["09-16"],
    "Caririaçu": ["06-29", "08-18"],
    "Cascavel": ["10-04", "10-17", "12-08"],
    "Caucaia": ["08-15", "10-15"],
    "Cedro": ["06-24", "10-21"],
    "Chaval": ["06-13", "11-22", "11-27"],
    "Chorozinho": ["03-13", "10-01"],
    "Coreaú": ["09-15"],
    "Crateús": ["07-06"],
    "Crato": ["06-21", "09-01"],
    "Croatá": ["09-15"],
    "Deputado Irapuan Pinheiro": ["10-31"],
    "Eusébio": ["07-26"],
    "Farias Brito": ["07-20", "12-08"],
    "Fortaleza": ["08-15"],
    "Fortim": ["09-21"],
    "Granja": ["06-27", "07-02", "07-27"],
    "Guaiúba": ["03-17", "09-14"],
    "Guaraciaba do Norte": ["08-15"],
    "Horizonte": ["03-06", "06-24"],
    "Icapuí": ["01-22"],
    "Icó": ["05-04", "12-18"],
    "Iguatu": ["01-25", "05-01", "07-26"],
    "Independência": ["07-26", "12-04"],
    "Ipaumirim": ["01-10", "12-08", "12-11"],
    "Ipu": ["01-20", "08-26"],
    "Ipueiras": ["10-15", "10-25"],
    "Iracema": ["10-28", "12-08"],
    "Irauçuba": ["05-20"],
    "Itaitinga": ["03-27"],
    "Itapajé": ["02-02", "05-22", "07-18", "07-20", "10-04"],
    "Itapipoca": ["01-20", "08-31", "09-24", "10-04"],
    "Itarema": ["02-05", "06-24", "10-13"],
    "Itatira": ["11-22"],
    "Jaguaretama": ["08-29"],
    "Jaguaribara": ["09-25"],
    "Jaguaribe": ["02-02", "08-12", "11-08"],
    "Jaguaruana": ["07-26", "10-04"],
    "Jardim": ["06-13"],
    "Jijoca de Jericoacoara": ["03-06", "12-13"],
    "Juazeiro do Norte": ["03-24", "07-22"],
    "Jucás": ["07-16"],
    "Lavras da Mangabeira": ["04-05", "05-20"],
    "Limoeiro do Norte": ["08-30", "12-08"],
    "Madalena": ["08-12"],
    "Maracanaú": ["03-06", "06-13"],
    "Maranguape": ["01-20", "09-08", "11-17"],
    "Marco": ["06-17"],
    "Massapê": ["02-05", "08-15", "08-23", "10-04"],
    "Mauriti": ["06-24", "07-18", "08-27", "12-08"],
    "Meruoca": ["03-11"],
    "Milagres": ["06-23", "08-15", "08-16", "08-17"],
    "Missão Velha": ["03-13", "07-11"],
    "Mombaça": ["06-27", "08-15"],
    "Monsenhor Tabosa": ["01-20", "11-22", "12-13"],
    "Morada Nova": ["06-11", "08-02"],
    "Morrinhos": ["09-06"],
    "Mucambo": ["07-26", "08-11", "12-12"],
    "Mulungu": ["01-20", "03-14", "09-15", "09-20"],
    "Nova Olinda": ["10-24"],
    "Nova Russas": ["08-14", "08-15", "11-11"],
    "Ocara": ["06-13"],
    "Orós": ["08-22", "09-01"],
    "Pacajus": ["12-08"],
    "Pacatuba": ["07-16", "10-08"],
    "Palhano": ["05-08"],
    "Paracuru": ["06-29", "11-27"],
    "Paraipaba": ["02-05", "11-01"],
    "Paramoti": ["07-26"],
    "Pedra Branca": ["01-20", "08-09", "11-13"],
    "Pentecoste": ["08-23", "10-04"],
    "Pereiro": ["08-30", "09-27"],
    "Pindoretama": ["11-27"],
    "Quixadá": ["10-27"],
    "Quixeramobim": ["08-15"],
    "Quixeré": ["05-15"],
    "Redenção": ["09-18"],
    "Reriutaba": ["08-15", "09-25"],
    "Russas": ["08-06", "10-07", "11-20", "11-27", "12-08"],
    "Santa Quitéria": ["05-22", "08-27"],
    "Santana do Acaraú": ["07-26", "11-03"],
    "Santana do Cariri": ["11-25"],
    "São Benedito": ["05-13", "11-25"],
    "São Gonçalo do Amarante": ["11-27"],
    "Senador Pompeu": ["09-15"],
    "Sobral": ["07-05", "12-08"],
    "Solonópole": ["10-22"],
    "Tabuleiro do Norte": ["08-15", "10-31"],
    "Tamboril": ["05-24"],
    "Tauá": ["05-03", "10-07"],
    "Tianguá": ["07-26", "07-31", "10-04"],
    "Trairi": ["11-22"],
    "Ubajara": ["08-24", "10-04"],
    "Umari": ["01-10", "11-16"],
    "Umirim": ["02-05", "03-19", "09-08", "09-21"],
    "Uruburetama": ["06-24", "08-01", "10-26", "11-01"],
    "Uruoca": ["08-15"],
    "Varjota": ["07-26", "07-27", "08-15"],
    "Várzea Alegre": ["10-10"],
    "Viçosa do Ceará": ["07-07", "08-12", "08-15", "08-22"],
  };
  const tjceSource = "https://www.tjce.jus.br/calendario/";
  const jfceSource = "https://www.jfce.jus.br/ja-e-possivel-conferir-os-feriados-da-justica-federal-no-ceara-em-2027/";
  const trf5Source = "https://www.trf5.jus.br/index.php/noticias/leitura-de-noticias?/id=328663";

  const jfce2027 = {
    "2027-02-10": "Quarta-feira de Cinzas · JFCE",
    "2027-03-25": "Data Magna do Ceará",
    "2027-10-28": "Dia do Servidor Público · JFCE",
  };
  const jfceFortaleza2027 = {
    "2027-03-19": "Dia de São José · sede da JFCE em Fortaleza",
    "2027-08-15": "Nossa Senhora da Assunção · Fortaleza",
  };
  const trf5Sede2027 = {
    "2027-02-10": "Quarta-feira de Cinzas · TRF5",
    "2027-03-06": "Data Magna de Pernambuco · TRF5",
    "2027-06-23": "Véspera de São João · TRF5",
    "2027-06-24": "São João · TRF5",
    "2027-07-16": "Nossa Senhora do Carmo · TRF5",
    "2027-10-28": "Dia do Servidor Público · TRF5",
  };
  const labels = { JFCE: "JFCE · 1º grau no Ceará", TRF5: "TRF5 · 2º grau (Recife)" };
  const label = court => labels[court] || court;
  const fortalezaAprilNote = " Aniversário de Fortaleza (13/04): informe como dia sem expediente apenas se houver ato aplicável.";
  const normalize = value => value.trim().normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ");

  function courts(state, regime) {
    const list = regime === "labor" ? ["TST"] : ["STF", "STJ"];
    if (!states.some(([code]) => code === state)) return list;

    if (regime === "labor") {
      return laborRegions.flatMap((region, index) => region.split(" ").includes(state) ? ["TRT" + (index + 1)] : []).concat(list);
    }
    const federal = federalRegions.findIndex(region => region.split(" ").includes(state));
    return [
      state === "DF" ? "TJDFT" : "TJ" + state,
      ...(state === "CE" ? ["JFCE"] : []),
      "TRF" + (federal + 1),
      ...list,
    ];
  }

  function profile(court, municipality) {
    const cityKey = normalize(municipality);
    const fortaleza = cityKey === "fortaleza";
    if (court === "JFCE") {
      return {
        court,
        federal: true,
        source: jfceSource,
        sourceLabel: "Calendário 2027 da JFCE · Portarias nº 129 e 166/2026",
        coverage: fortaleza
          ? "JFCE · calendário de 2027 da sede em Fortaleza." + fortalezaAprilNote
          : "JFCE · calendário geral de 2027. Selecione Fortaleza para as datas exclusivas da sede. As subseções do interior têm atos próprios.",
        localHoliday: date => (fortaleza && jfceFortaleza2027[date]) || jfce2027[date] || "",
      };
    }
    if (court === "TRF5") {
      return {
        court,
        federal: true,
        source: trf5Source,
        sourceLabel: "Calendário 2027 do TRF5 · Ato nº 567/2026",
        coverage: "TRF5 · calendário de 2027 da sede em Recife. Para o primeiro grau no Ceará, selecione JFCE.",
        localHoliday: date => trf5Sede2027[date] || "",
      };
    }
    if (court !== "TJCE") return { court, federal: /^TRF[1-6]$/.test(court) };
    const city = Object.keys(tjce2027).find(name => normalize(name) === cityKey);
    return {
      court,
      city,
      source: tjceSource,
      sourceLabel: "Calendário Eletrônico do TJCE",
      coverage: city ? "TJCE · eventos de 2027 localizados para " + city + "." + (fortaleza ? fortalezaAprilNote : "")
        : "TJCE · datas estaduais e forenses de 2027. Informe o município para incluir as datas locais disponíveis.",
      localHoliday(date) {
        if ((date >= "2026-12-20" && date <= "2027-01-06") ||
            (date >= "2027-12-20" && date <= "2028-01-06")) return "Recesso forense do TJCE";
        if (date === "2027-03-19") return "Dia de São José · TJCE";
        if (date === "2027-03-25") return "Data Magna do Ceará";
        if (fortaleza && date === "2027-08-15") return "Nossa Senhora da Assunção · Fortaleza";
        if (city && date.startsWith("2027-") && tjce2027[city].includes(date.slice(5))) return "Feriado municipal em " + city;
        return "";
      },
    };
  }

  return { states, courts, label, profile, tjceCities: Object.keys(tjce2027), superior };
})();
