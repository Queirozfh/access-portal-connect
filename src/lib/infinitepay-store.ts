const STORE_PRODUCTS: Record<string, { url: string; priceCents: number }> = {
  "2:monthly": {
    url: "https://loja.infinitepay.io/giovani-queiroz-jww/vtg2405-essencial---mensal",
    priceCents: 1990,
  },
  "3:monthly": {
    url: "https://loja.infinitepay.io/giovani-queiroz-jww/jir3847-intermediario---mensal",
    priceCents: 3290,
  },
  "4:monthly": {
    url: "https://loja.infinitepay.io/giovani-queiroz-jww/zhz1625-avancado---mensal",
    priceCents: 4290,
  },
  "5:monthly": {
    url: "https://loja.infinitepay.io/giovani-queiroz-jww/sph6112-completo-e-pj---mensal",
    priceCents: 4990,
  },
  "2:annual": {
    url: "https://loja.infinitepay.io/giovani-queiroz-jww/dgi4600-essencial---anual",
    priceCents: 19990,
  },
  "3:annual": {
    url: "https://loja.infinitepay.io/giovani-queiroz-jww/wei4625-intermediario---anual",
    priceCents: 29990,
  },
  "4:annual": {
    url: "https://loja.infinitepay.io/giovani-queiroz-jww/qly4046-avancado---anual",
    priceCents: 36990,
  },
  "5:annual": {
    url: "https://loja.infinitepay.io/giovani-queiroz-jww/hoq1214-completo-e-pj---anual",
    priceCents: 39990,
  },
};

export function infinitePayStoreProduct(plan: {
  access_level: number;
  duration_days: number;
  price_cents: number;
}) {
  const period = plan.duration_days >= 360 ? "annual" : plan.duration_days === 30 ? "monthly" : null;
  if (!period) return null;
  const product = STORE_PRODUCTS[`${plan.access_level}:${period}`];
  if (!product || product.priceCents !== plan.price_cents) return null;
  return { ...product, period };
}

