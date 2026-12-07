// fetch_prices.js
// Descarga el listado oficial de precios de carburantes del Ministerio para la
// Transición Ecológica y genera un JSON pequeño con las medias nacionales por
// tipo de combustible. Se ejecuta a diario desde GitHub Actions.
// Si el servidor del Ministerio no responde (error 503, cortes, lentitud),
// reintenta varias veces con esperas cada vez más largas antes de rendirse.
// Requiere Node 18+ (usa fetch nativo).

const fs = require("fs");

// El Ministerio publica los mismos datos en dos direcciones. Probamos las dos
// en cada intento: si una devuelve error (p. ej. 503), usamos la otra.
const URLS_MINETUR = (
  process.env.MINETUR_URL ||
  [
    "https://energia.serviciosmin.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres/",
    "https://sedeaplicaciones.minetur.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres/",
  ].join(",")
)
  .split(",")
  .map((u) => u.trim())
  .filter(Boolean);

// Esperas (en segundos) entre intentos: 6 intentos en total, ~7 minutos máximo.
const ESPERAS_SEG = (process.env.ESPERAS_SEG || "15,30,60,120,180")
  .split(",")
  .map(Number);

const TIMEOUT_MS = 90000; // máximo por intento

function parseNumEs(v) {
  if (v === undefined || v === null || v === "") return null;
  const n = parseFloat(String(v).replace(",", "."));
  return Number.isNaN(n) ? null : n;
}

function promedio(valores) {
  const limpio = valores.filter((v) => v !== null && v > 0.2 && v < 4);
  if (!limpio.length) return null;
  const suma = limpio.reduce((a, b) => a + b, 0);
  return Math.round((suma / limpio.length) * 1000) / 1000;
}

const dormir = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function descargar(url) {
  const ctrl = new AbortController();
  const temporizador = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": "javier-berchez-calculadora/1.0 (uso personal)",
      },
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const data = await res.json();
    if (!data.ListaEESSPrecio || !data.ListaEESSPrecio.length) {
      throw new Error("El Ministerio no ha devuelto estaciones");
    }
    return data;
  } finally {
    clearTimeout(temporizador);
  }
}

async function descargarConReintentos() {
  let ultimoError;
  for (let ronda = 0; ronda <= ESPERAS_SEG.length; ronda++) {
    for (const url of URLS_MINETUR) {
      const host = new URL(url).host;
      try {
        const data = await descargar(url);
        console.log(`Datos obtenidos de ${host} (ronda ${ronda + 1})`);
        return data;
      } catch (err) {
        ultimoError = err;
        console.error(`Ronda ${ronda + 1}, ${host}: ${err.message}`);
      }
    }
    if (ronda < ESPERAS_SEG.length) {
      console.error(`Reintentando en ${ESPERAS_SEG[ronda]} segundos...`);
      await dormir(ESPERAS_SEG[ronda] * 1000);
    }
  }
  throw new Error("Error al descargar precios tras varios intentos: " + ultimoError.message);
}

async function main() {
  const data = await descargarConReintentos();
  const lista = data.ListaEESSPrecio;

  const salida = {
    actualizado: new Date().toISOString(),
    fecha_fuente: data.Fecha || null,
    num_estaciones: lista.length,
    gasolina95: promedio(lista.map((e) => parseNumEs(e["Precio Gasolina 95 E5"]))),
    gasolina98: promedio(lista.map((e) => parseNumEs(e["Precio Gasolina 98 E5"]))),
    gasoleoA: promedio(lista.map((e) => parseNumEs(e["Precio Gasoleo A"]))),
    gasoleoPremium: promedio(lista.map((e) => parseNumEs(e["Precio Gasoleo Premium"]))),
    biodiesel: promedio(lista.map((e) => parseNumEs(e["Precio Biodiesel"]))),
    glp: promedio(lista.map((e) => parseNumEs(e["Precio Gases licuados del petróleo"]))),
  };

  fs.writeFileSync("precios-carburantes.json", JSON.stringify(salida, null, 2), "utf-8");
  console.log("precios-carburantes.json generado:", salida);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
