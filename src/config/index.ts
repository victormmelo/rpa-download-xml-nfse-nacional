import path from "node:path";
import process from "node:process";
import { normalizeStoragePrefix } from "../storage/prefix.js";

const cwd = () => process.cwd();

export interface AppPaths {
  root: string;
  downloads: string;
  logs: string;
  data: string;
  artifacts: string;
  screenshots: string;
}

export interface LoginSelectors {
  user: string;
  password: string;
  submit: string;
  /** Opcional: clique inicial (ex.: "Entrar") antes do formulário. */
  entry: string | undefined;
}

export interface EmitidasConfig {
  url: string;
  dataInicioSelector: string;
  dataFimSelector: string;
  filtrarSelector: string;
  dataInicioValor: string;
  dataFimValor: string;
  /** Linhas da grade (ex.: tbody tr dentro de #searchbar). */
  rowSelector: string;
  /**
   * Mensagem quando não há notas no período (`<span class="sem-registros">Nenhum registro encontrado</span>`).
   * XPath alternativo informado: `/html/body/div[1]/span` — preferir classe quando estável.
   */
  semRegistrosSelector: string;
  /** Base para resolver hrefs relativos (ex.: link Download XML). */
  siteOrigin: string;
  /** Link “Download XML” dentro de cada linha (`a[href*="/Notas/Download/NFSe/"]`). */
  xmlLinkSelector: string;
  /**
   * Elemento dentro da linha que indica nota cancelada (ex.: ícone `tb-cancelada.svg`).
   * Relativo a cada `<tr>` da listagem.
   */
  situacaoCanceladaSelector: string;
  /** Menu “⋯” na linha — usado no fallback se `request.get` falhar. */
  menuTriggerSelector: string | undefined;
  /** Subpasta em `downloads/`: `runId` | `period` | `none`. */
  downloadSubdirMode: "runId" | "period" | "none";
  /** Se `{id}.xml` já existe e é válido: `skip` (padrão) ou `overwrite` (baixa de novo). */
  xmlIfExists: "skip" | "overwrite";
  /** `ul.pagination` — ausente quando há poucos registros. */
  paginationRootSelector: string;
  /** Link “Próxima” clicável (fora de `li.disabled`). */
  paginationNextSelector: string;
  /** Indicador da página ativa (anti-loop). */
  paginationActiveSelector: string;
  maxPages: number;
  /** Pausa entre páginas (ms), 0 = desligado. */
  paginationDelayMs: number;
}

/** Alias semântico: o mesmo shape serve a emitidas e recebidas no portal. */
export type NotasListagemConfig = EmitidasConfig;

export type NotasListagemPhase = "emitidas" | "recebidas";

export interface StorageS3Settings {
  bucket: string;
  /** Sem `/` nas pontas. */
  prefix: string;
}

export interface AppStorageConfig {
  mode: "local" | "s3";
  s3: StorageS3Settings | null;
  /** Região do cliente S3 quando `mode === "s3"`. */
  s3Region: string | null;
}

export interface AppConfig {
  paths: AppPaths;
  storage: AppStorageConfig;
  portalUrl: string;
  navigationTimeoutMs: number;
  defaultTimeoutMs: number;
  credentials: { user: string; password: string } | null;
  loginSelectors: LoginSelectors;
  emitidas: EmitidasConfig;
  /** Mesma lógica de seletores/datas que emitidas; URL e overrides via `NFSE_RECEBIDAS_*`. */
  recebidas: EmitidasConfig;
  /** Se false, após emitidas o fluxo encerra sem abrir Notas recebidas. */
  runRecebidas: boolean;
  /** IANA: usado em `runId` e carimbos de screenshot (padrão horário de Brasília). */
  runIdTimeZone: string;
}

/** Parâmetros por execução (API): credenciais e período no formato DD/MM/AAAA do portal. */
export interface RunParams {
  usuario: string;
  senha: string;
  periodoInicial: string;
  periodoFinal: string;
}

/** Padrão de data aceita pelo formulário do Emissor Nacional. */
export const PORTAL_DATE_PATTERN = /^\d{2}\/\d{2}\/\d{4}$/;

export function isValidPortalDate(value: string): boolean {
  if (!PORTAL_DATE_PATTERN.test(value)) return false;
  const [dd, mm, yyyy] = value.split("/").map((x) => Number(x));
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31 || yyyy < 1900 || yyyy > 2100) return false;
  return true;
}

/** Sobrescreve credenciais e alinha período de emitidas e recebidas. */
export function withRunParams(config: AppConfig, params: RunParams): AppConfig {
  return {
    ...config,
    credentials: { user: params.usuario, password: params.senha },
    emitidas: {
      ...config.emitidas,
      dataInicioValor: params.periodoInicial,
      dataFimValor: params.periodoFinal,
    },
    recebidas: {
      ...config.recebidas,
      dataInicioValor: params.periodoInicial,
      dataFimValor: params.periodoFinal,
    },
  };
}

function env(name: string, fallback?: string): string | undefined {
  const v = process.env[name];
  if (v === undefined || v === "") return fallback;
  return v;
}

function parseRunRecebidas(v: string | undefined): boolean {
  const x = (v ?? "true").toLowerCase().trim();
  if (x === "false" || x === "0" || x === "no" || x === "off") return false;
  return true;
}

function parseXmlIfExists(v: string | undefined): "skip" | "overwrite" {
  const x = (v ?? "skip").toLowerCase().trim();
  if (x === "overwrite" || x === "replace" || x === "sobrescrever") return "overwrite";
  return "skip";
}

function parseDownloadSubdirMode(v: string | undefined): "runId" | "period" | "none" {
  const x = (v ?? "runId").toLowerCase().trim();
  if (x === "period" || x === "periodo") return "period";
  if (x === "none" || x === "flat" || x === "") return "none";
  return "runId";
}

function assertValidIanaTimeZone(tz: string): void {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
  } catch {
    throw new Error(
      `NFSE_RUN_ID_TIMEZONE inválido: "${tz}". Use um ID IANA (ex.: America/Sao_Paulo).`,
    );
  }
}

function parseStorageBackend(): AppStorageConfig {
  const raw = (env("NFSE_STORAGE_BACKEND", "local") ?? "local").toLowerCase().trim();
  if (raw !== "s3" && raw !== "local") {
    throw new Error(`NFSE_STORAGE_BACKEND inválido: "${raw}". Use local ou s3.`);
  }
  if (raw === "local") {
    return { mode: "local", s3: null, s3Region: null };
  }
  const bucket = env("AWS_S3_BUCKET");
  const region = env("AWS_REGION");
  if (!bucket) {
    throw new Error("AWS_S3_BUCKET é obrigatório quando NFSE_STORAGE_BACKEND=s3.");
  }
  if (!region) {
    throw new Error("AWS_REGION é obrigatório quando NFSE_STORAGE_BACKEND=s3.");
  }
  return {
    mode: "s3",
    s3: {
      bucket,
      prefix: normalizeStoragePrefix(env("STORAGE_PREFIX")),
    },
    s3Region: region,
  };
}

function buildEmitidasConfig(): EmitidasConfig {
  return {
    url: env(
      "NFSE_NOTAS_EMITIDAS_URL",
      "https://www.nfse.gov.br/EmissorNacional/Notas/Emitidas",
    )!,
    dataInicioSelector: env("NFSE_EMITIDAS_DATA_INICIO_SELECTOR", "#datainicio")!,
    dataFimSelector: env("NFSE_EMITIDAS_DATA_FIM_SELECTOR", "#datafim")!,
    filtrarSelector: env(
      "NFSE_EMITIDAS_FILTRAR_SELECTOR",
      'xpath=//*[@id="searchbar"]/form/div[2]/div[2]/div[2]/button',
    )!,
    dataInicioValor: env("NFSE_EMITIDAS_DATA_INICIO", "01/06/2025")!,
    dataFimValor: env("NFSE_EMITIDAS_DATA_FIM", "30/06/2025")!,
    rowSelector: env("NFSE_EMITIDAS_ROW_SELECTOR", "tr[data-chave]")!,
    semRegistrosSelector: env(
      "NFSE_EMITIDAS_SEM_REGISTROS_SELECTOR",
      "span.sem-registros",
    )!,
    siteOrigin: env("NFSE_SITE_ORIGIN", "https://www.nfse.gov.br")!,
    xmlLinkSelector: env(
      "NFSE_EMITIDAS_XML_LINK_SELECTOR",
      'a[href*="/Notas/Download/NFSe/"]',
    )!,
    situacaoCanceladaSelector: env(
      "NFSE_EMITIDAS_SITUACAO_CANCELADA_SELECTOR",
      'img[src*="tb-cancelada"]',
    )!,
    menuTriggerSelector: env("NFSE_EMITIDAS_MENU_TRIGGER_SELECTOR", "a.icone-trigger"),
    downloadSubdirMode: parseDownloadSubdirMode(env("NFSE_DOWNLOAD_SUBDIR", "runId")),
    xmlIfExists: parseXmlIfExists(env("NFSE_XML_IF_EXISTS", "skip")),
    paginationRootSelector: env("NFSE_EMITIDAS_PAGINATION_ROOT", "ul.pagination")!,
    paginationNextSelector: env(
      "NFSE_EMITIDAS_PAGINATION_NEXT",
      'ul.pagination li:not(.disabled) a[data-original-title="Próxima"]',
    )!,
    paginationActiveSelector: env(
      "NFSE_EMITIDAS_PAGINATION_ACTIVE",
      "ul.pagination li.active a",
    )!,
    maxPages: (() => {
      const n = Number(env("NFSE_MAX_PAGES", "500"));
      if (!Number.isFinite(n) || n < 1) return 500;
      return Math.min(Math.floor(n), 10_000);
    })(),
    paginationDelayMs: Math.max(0, Number(env("NFSE_PAGINATION_DELAY_MS", "0")) || 0),
  };
}

function buildRecebidasConfig(emitidas: EmitidasConfig): EmitidasConfig {
  return {
    url: env(
      "NFSE_NOTAS_RECEBIDAS_URL",
      "https://www.nfse.gov.br/EmissorNacional/Notas/Recebidas",
    )!,
    dataInicioSelector: env("NFSE_RECEBIDAS_DATA_INICIO_SELECTOR", emitidas.dataInicioSelector)!,
    dataFimSelector: env("NFSE_RECEBIDAS_DATA_FIM_SELECTOR", emitidas.dataFimSelector)!,
    filtrarSelector: env("NFSE_RECEBIDAS_FILTRAR_SELECTOR", emitidas.filtrarSelector)!,
    dataInicioValor: env("NFSE_RECEBIDAS_DATA_INICIO", emitidas.dataInicioValor)!,
    dataFimValor: env("NFSE_RECEBIDAS_DATA_FIM", emitidas.dataFimValor)!,
    rowSelector: env("NFSE_RECEBIDAS_ROW_SELECTOR", emitidas.rowSelector)!,
    semRegistrosSelector: env(
      "NFSE_RECEBIDAS_SEM_REGISTROS_SELECTOR",
      emitidas.semRegistrosSelector,
    )!,
    siteOrigin: env("NFSE_RECEBIDAS_SITE_ORIGIN", emitidas.siteOrigin)!,
    xmlLinkSelector: env("NFSE_RECEBIDAS_XML_LINK_SELECTOR", emitidas.xmlLinkSelector)!,
    situacaoCanceladaSelector: env(
      "NFSE_RECEBIDAS_SITUACAO_CANCELADA_SELECTOR",
      emitidas.situacaoCanceladaSelector,
    )!,
    menuTriggerSelector:
      env("NFSE_RECEBIDAS_MENU_TRIGGER_SELECTOR") ?? emitidas.menuTriggerSelector,
    downloadSubdirMode: emitidas.downloadSubdirMode,
    xmlIfExists: emitidas.xmlIfExists,
    paginationRootSelector: env(
      "NFSE_RECEBIDAS_PAGINATION_ROOT",
      emitidas.paginationRootSelector,
    )!,
    paginationNextSelector: env(
      "NFSE_RECEBIDAS_PAGINATION_NEXT",
      emitidas.paginationNextSelector,
    )!,
    paginationActiveSelector: env(
      "NFSE_RECEBIDAS_PAGINATION_ACTIVE",
      emitidas.paginationActiveSelector,
    )!,
    maxPages: emitidas.maxPages,
    paginationDelayMs: emitidas.paginationDelayMs,
  };
}

/**
 * Carrega configuração a partir do ambiente. Credenciais são opcionais (API pode enviar por requisição).
 */
export function loadAppConfigFromEnv(): AppConfig {
  const root = cwd();
  const paths: AppPaths = {
    root,
    downloads: path.join(root, "downloads"),
    logs: path.join(root, "logs"),
    data: path.join(root, "data"),
    artifacts: path.join(root, "artifacts"),
    screenshots: path.join(root, "artifacts", "screenshots"),
  };

  const portalUrl = env("NFSE_PORTAL_URL");
  if (!portalUrl) {
    throw new Error("NFSE_PORTAL_URL não definido. Copie .env.example para .env e configure.");
  }

  const user = env("NFSE_USER");
  const password = env("NFSE_PASSWORD");
  const credentials =
    user && password
      ? { user, password }
      : null;

  const emitidas = buildEmitidasConfig();

  const runIdTimeZone = env("NFSE_RUN_ID_TIMEZONE", "America/Sao_Paulo")!;
  assertValidIanaTimeZone(runIdTimeZone);

  return {
    paths,
    storage: parseStorageBackend(),
    portalUrl,
    navigationTimeoutMs: Number(env("NFSE_NAV_TIMEOUT_MS", "60000")),
    defaultTimeoutMs: Number(env("NFSE_TIMEOUT_MS", "30000")),
    credentials,
    loginSelectors: {
      /** Portal: https://www.nfse.gov.br/EmissorNacional/Login — equiv. //*[@id="Inscricao"] */
      user: env("NFSE_LOGIN_USER_SELECTOR", "#Inscricao")!,
      /** equiv. //*[@id="Senha"] */
      password: env("NFSE_LOGIN_PASSWORD_SELECTOR", "#Senha")!,
      submit: env(
        "NFSE_LOGIN_SUBMIT_SELECTOR",
        "xpath=/html/body/section/div/div/div[2]/div[2]/div[1]/div/form/div[3]/button",
      )!,
      entry: env("NFSE_LOGIN_ENTRY_SELECTOR"),
    },
    emitidas,
    recebidas: buildRecebidasConfig(emitidas),
    runRecebidas: parseRunRecebidas(env("NFSE_RUN_RECEBIDAS")),
    runIdTimeZone,
  };
}

/** @deprecated Use `loadAppConfigFromEnv`; mantido por compatibilidade. */
export const loadConfig = loadAppConfigFromEnv;
