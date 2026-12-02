// ============================================================================
// BedSense.ino — Firmware unificado ESP32 para la capa inteligente (LPP).
//
// Junta en un solo sketch:
//   - Lectura de 6 FSR406 (ADC1, 12 bits) para el mapa de presión.
//   - Temperatura/humedad con sensor seleccionable: AHT20 (I²C, final) o
//     DHT11/DHT22 (un solo hilo, pin 27). Se elige en TH_SENSOR más abajo.
//   - Pantalla TFT ILI9341 (SPI) con postura, tiempo acumulado, T/H y alarmas.
//   - Buzzer + LED locales: buzzer = pitido corto al cambiar de posición; LED =
//     indicador de cama vacía (encendido solo cuando no hay nadie en la cama).
//   - Wi-Fi + Supabase: POST a `readings`, POST a `alerts` y PATCH de `devices`
//     para reflejar el estado de alarma en la web.
//   - Al arrancar lee `settings` para usar los umbrales configurados en la web
//     (sin reflashear); si falla, usa los defaults de abajo.
//
// Para "probar las conexiones", abre el Monitor Serie a 115200 baudios:
//   - "WiFi conectado"  → la red funciona
//   - "DHT iniciado"    → el sensor de temperatura/humedad responde
//   - "POST → HTTP 201" → Supabase recibió la lectura (conexión OK)
//   - lecturas p1..p6   → los FSR responden
//
// Librerías (Arduino Library Manager):
//   Adafruit AHTX0 (solo si TH_SENSOR=0) · DHT sensor library (si TH_SENSOR=1/2)
//   Adafruit GFX · Adafruit ILI9341 · Adafruit BusIO
// ============================================================================

// ============================================================================
// SENSOR DE TEMPERATURA/HUMEDAD — elige UNO (deja comentados los otros dos)
//   0 = AHT20 (I²C, SDA 21 / SCL 22) — sensor FINAL del proyecto
//   1 = DHT11 (un solo hilo, pin 27) — montaje provisional actual
//   2 = DHT22 (un solo hilo, pin 27) — sustituto usado en Wokwi
// ============================================================================
#define TH_SENSOR 1

const int DHT_PIN = 27;   // solo si TH_SENSOR es 1 o 2

#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <Wire.h>
#include <SPI.h>
#include <time.h>
#include <math.h>
#if TH_SENSOR == 0
#include <Adafruit_AHTX0.h>
#endif
#if TH_SENSOR == 1 || TH_SENSOR == 2
#include <DHT.h>
#endif
#include <Adafruit_GFX.h>
#include <Adafruit_ILI9341.h>

// ---------------------------------------------------------------------------
// CONFIGURACIÓN (edita solo esto)
// ---------------------------------------------------------------------------

// --- Red Wi-Fi --------------------------------------------------------------
const char* WIFI_SSID = "Galaxy Note20 Cinthya";
const char* WIFI_PASS = "12345678";

// --- Supabase (PostgREST) ----------------------------------------------------
// Base REST. Se concatenan los recursos: /readings, /alerts, /settings, /devices
const char* SUPABASE_BASE = "https://vjiqkeckqkejxmddqubx.supabase.co/rest/v1";
const char* SUPABASE_KEY  = "sb_publishable_VUAoX4rmJ2caeT2IJ-h2zg_E1O1a29i";

// --- Identificador del dispositivo (el que crea el schema.sql) ---------------
const char* DEVICE_ID = "esp32-001";

// --- Pines de los 6 FSR406 (ADC1: 32..39, seguros con Wi-Fi) ----------------
//     p1=occipital, p2=escápula izq, p3=escápula der, p4=sacro,
//     p5=talón izq, p6=talón der. Ajusta al cableado real.
const int FSR_PINS[6] = {32, 33, 34, 35, 36, 39};

// --- AHT20 (I²C) — solo si TH_SENSOR == 0 -------------------------------------
#define AHT_SDA 21
#define AHT_SCL 22

// --- Pantalla TFT ILI9341 (VSPI por defecto) ---------------------------------
//     SCK=18, MOSI=23, MISO=19 (SPI por hardware). CS/DC/RST configurables.
#define TFT_CS   5
#define TFT_DC   4
#define TFT_RST  16
#define TFT_SCK  18
#define TFT_MOSI 23
#define TFT_MISO 19

// --- Indicadores locales -----------------------------------------------------
const int LED_STATUS = 26;   // encendido solo cuando la cama está vacía
const int BUZZER     = 25;   // pitido corto solo al cambiar de posición

// --- Intervalo de envío por defecto (ms). Se sobreescribe con settings.tx_interval_s
//     si se puede leer. 5000 = 5 s (demo "en tiempo real"). La web muestra el
//     mismo ritmo al sondear cada ~4 s.
const unsigned long TX_INTERVAL_MS_DEFAULT = 5000;
const unsigned long TX_INTERVAL_MS_MIN     = 2000;

// --- Reloj (NTP) para mostrar la hora actual en pantalla --------------------
//     Chile continental: UTC-3 en horario de verano, UTC-4 en invierno.
//     Ajusta GMT_OFFSET_S según la época del año (o usa un servidor con TZ).
const long GMT_OFFSET_S      = -3 * 3600;  // UTC-3 (verano)
const int  DAYLIGHT_OFFSET_S = 0;

// --- Umbrales por defecto (coinciden con CONFIG.FIRMWARE en config.js). ------
//     Si el GET de settings funciona, estos se reemplazan por los de la web.
struct Thresholds {
  int   empty_bed_min_weight = 300;   // suma p1..p6 por debajo → cama vacía
  int   side_diff_pct        = 15;    // % mínimo para asignar lado
  float delta_temp_c         = 1.5;   // variación °C → alerta por temperatura
  int   confirm_min          = 10;    // minutos para confirmar una postura
  int   alert_min            = 120;   // minutos antes de alertar por tiempo
  int   tx_interval_s        = 5;     // segundos entre envíos (demo)
} umb;

// ---------------------------------------------------------------------------
// Objetos
// ---------------------------------------------------------------------------

#if TH_SENSOR == 0
Adafruit_AHTX0 aht;
#elif TH_SENSOR == 1
DHT dht(DHT_PIN, DHT11);
#elif TH_SENSOR == 2
DHT dht(DHT_PIN, DHT22);
#endif
Adafruit_ILI9341 tft(TFT_CS, TFT_DC, TFT_RST);

WiFiClientSecure client;

// Estado de postura / alarma ------------------------------------------------
String  currentPosture   = "supina";
bool    postureReady     = false;  // evita pitar con la postura por defecto al arrancar
unsigned long postureStartMs = 0;
String  activeAlarm      = "";   // "" | "empty_bed" | "stationary" | "temp_variation"
bool    alarmStable      = false;
float   tempBaseline     = -999.0f;
bool    tempBaselineSet  = false;
unsigned long lastSend   = 0;
unsigned long txIntervalMs = TX_INTERVAL_MS_DEFAULT;
unsigned long lastDisplayMs = 0;  // refresca la pantalla ~1 vez/seg (reloj)

// Última lectura T/H válida: si el DHT11 falla un muestreo (NaN por leer antes
// de su mínimo de ~2 s, o por ruido), se reenvía el último valor bueno en vez
// de -999/-1, para que la web no muestre huecos.
float lastTemp = -999.0f;
float lastHum  = -1.0f;

// ---------------------------------------------------------------------------
// Wi-Fi
// ---------------------------------------------------------------------------

void conectarWiFi() {
  Serial.printf("Conectando a Wi-Fi %s ...", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);

  int intentos = 0;
  while (WiFi.status() != WL_CONNECTED && intentos < 30) {
    delay(500);
    Serial.print(".");
    intentos++;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println();
    Serial.print("WiFi conectado. IP: ");
    Serial.println(WiFi.localIP());
  } else {
    Serial.println();
    Serial.println("No se pudo conectar a Wi-Fi. Reintentando en 10 s...");
    delay(10000);
  }
}

// ---------------------------------------------------------------------------
// Sensores
// ---------------------------------------------------------------------------

// Lee un FSR promediando N muestras para reducir ruido.
int leerFsr(int pin) {
  const int N = 8;
  long suma = 0;
  for (int i = 0; i < N; i++) {
    suma += analogRead(pin);
    delay(2);
  }
  return suma / N;
}

bool leerTH(float &temp, float &hum) {
#if TH_SENSOR == 0
  sensors_event_t h, t;
  if (!aht.getEvent(&h, &t)) return false;
  temp = t.temperature;
  hum  = h.relative_humidity;
  return true;
#else
  float t = dht.readTemperature();
  float h = dht.readHumidity();
  if (isnan(t) || isnan(h)) return false;
  temp = t;
  hum  = h;
  return true;
#endif
}

// Postura orientativa: compara lado izquierdo (p2+p5) vs derecho (p3+p6).
// Misma lógica que config.js (SIDE_DIFF_PCT) y que la simulación Wokwi.
String detectarPostura(int p[6]) {
  int total = 0;
  for (int i = 0; i < 6; i++) total += p[i];
  if (total < umb.empty_bed_min_weight) return "fuera_cama";

  int izq = p[1] + p[4];  // p2 + p5
  int der = p[2] + p[5];  // p3 + p6
  if (izq + der == 0) return "supina";
  int dif = (izq - der) * 100 / (izq + der); // % con signo

  if (dif > umb.side_diff_pct)  return "lateral_izq";
  if (dif < -umb.side_diff_pct) return "lateral_der";
  return "supina";
}

// ---------------------------------------------------------------------------
// Supabase (PostgREST)
// ---------------------------------------------------------------------------

// GET/POST/PATCH genérico. Devuelve el código HTTP y deja el cuerpo en `resp`.
int supabaseSend(const char* method, const String& resource, const String& body, String& resp) {
  String url = String(SUPABASE_BASE) + resource;

  client.setInsecure(); // no verifica el certificado (OK para proyecto académico)

  HTTPClient http;
  http.setReuse(true); // mantiene el socket TLS/TCP abierto entre envíos:
                       // evita re-hacer el handshake TLS (~2-5 s) en cada POST.
  http.begin(client, url);
  http.addHeader("apikey", SUPABASE_KEY);
  http.addHeader("Authorization", String("Bearer ") + SUPABASE_KEY);
  http.addHeader("Content-Type", "application/json");
  if (strcmp(method, "PATCH") == 0) {
    http.addHeader("Prefer", "return=representation");
  }

  int codigo;
  if (strcmp(method, "GET") == 0)      codigo = http.GET();
  else if (strcmp(method, "POST") == 0) codigo = http.POST(body);
  else                                  codigo = http.PATCH(body);

  resp = http.getString();
  http.end();
  return codigo;
}

// Extrae un número de una clave JSON ("key":valor). Devuelve fallback si no está.
float jsonNumber(const String& json, const String& key, float fallback) {
  String needle = "\"" + key + "\":";
  int idx = json.indexOf(needle);
  if (idx < 0) return fallback;

  int start = idx + needle.length();
  while (start < (int)json.length() && json[start] == ' ') start++;
  if (json[start] == 'n') return fallback; // null

  int end = start;
  while (end < (int)json.length() &&
         (isDigit(json[end]) || json[end] == '-' || json[end] == '.')) end++;
  String num = json.substring(start, end);
  if (num.length() == 0) return fallback;
  return num.toFloat();
}

// Al arrancar: lee los umbrales de `settings` (los que edita la web en Ajustes).
void leerSettings() {
  String resp;
  int code = supabaseSend("GET", "/settings?device_id=eq." + String(DEVICE_ID) + "&limit=1", "", resp);
  if (code < 200 || code >= 300 || resp.length() == 0) {
    Serial.println("GET settings falló (se usan umbrales por defecto).");
    return;
  }

  umb.empty_bed_min_weight = (int)jsonNumber(resp, "empty_bed_min_weight", umb.empty_bed_min_weight);
  umb.side_diff_pct        = (int)jsonNumber(resp, "side_diff_pct", umb.side_diff_pct);
  umb.delta_temp_c         = jsonNumber(resp, "delta_temp_c", umb.delta_temp_c);
  umb.confirm_min          = (int)jsonNumber(resp, "confirm_min", umb.confirm_min);
  umb.alert_min            = (int)jsonNumber(resp, "alert_min", umb.alert_min);

  unsigned long txS = (unsigned long)jsonNumber(resp, "tx_interval_s", (float)(TX_INTERVAL_MS_DEFAULT / 1000));
  if (txS < 1) txS = 1;
  txIntervalMs = constrain(txS * 1000UL, TX_INTERVAL_MS_MIN, 3600000UL);

  Serial.printf("Settings aplicadas: empty=%d, side=%d, deltaT=%.1f, confirm=%d, alert=%d, tx=%lus\n",
                umb.empty_bed_min_weight, umb.side_diff_pct, umb.delta_temp_c,
                umb.confirm_min, umb.alert_min, (unsigned long)(txIntervalMs / 1000));
}

// POST a `readings` con el formato que espera la web (apiClient.js).
bool enviarLectura(int p[6], float temp, float hum, String postura) {
  String body = String("{")
    + "\"device_id\":\"" + DEVICE_ID + "\","
    + "\"posture\":\"" + postura + "\","
    + "\"p1\":" + p[0]
    + ",\"p2\":" + p[1]
    + ",\"p3\":" + p[2]
    + ",\"p4\":" + p[3]
    + ",\"p5\":" + p[4]
    + ",\"p6\":" + p[5]
    + ",\"temp\":" + String(temp, 1)
    + ",\"hum\":" + String(hum, 1)
    + "}";

  String resp;
  int codigo = supabaseSend("POST", "/readings", body, resp);

  Serial.printf("POST readings → HTTP %d", codigo);
  if (codigo >= 200 && codigo < 300) {
    Serial.println(" (lectura recibida)");
    return true;
  }
  Serial.print(" (ERROR) ");
  Serial.println(resp);
  return false;
}

// POST a `alerts` al activarse una alerta nueva.
void publicarAlerta(String tipo) {
  String sev = "warning";
  String msg;
  if (tipo == "empty_bed")      msg = "Cama vacía: presión total bajo el umbral.";
  else if (tipo == "stationary") msg = "Tiempo máximo en la misma posición superado. Se recomienda cambio.";
  else if (tipo == "temp_variation") msg = "Variación de temperatura detectada en la zona de contacto.";
  else return;

  String body = String("{")
    + "\"device_id\":\"" + DEVICE_ID + "\","
    + "\"severity\":\"" + sev + "\","
    + "\"type\":\"" + tipo + "\","
    + "\"message\":\"" + msg + "\","
    + "\"ack\":false"
    + "}";

  String resp;
  int codigo = supabaseSend("POST", "/alerts", body, resp);
  Serial.printf("POST alerts → HTTP %d %s\n", codigo, (codigo >= 200 && codigo < 300) ? "" : resp.c_str());
}

// PATCH de `devices` para que la web muestre el estado de la alarma (buzzer/LED).
// (alarm_ts se deja a null: la marca de tiempo real la pone `alerts.ts` con
//  default now(); el ESP32 no tiene reloj NTP para generar una ISO válida.)
void actualizarAlarmaDispositivo(bool activa, String tipo) {
  String body = String("{")
    + "\"alarm_active\":" + (activa ? "true" : "false")
    + ",\"alarm_type\":" + (activa ? ("\"" + tipo + "\"") : "null")
    + "}";

  String resp;
  int codigo = supabaseSend("PATCH", "/devices?id=eq." + String(DEVICE_ID), body, resp);
  Serial.printf("PATCH devices → HTTP %d %s\n", codigo, (codigo >= 200 && codigo < 300) ? "" : resp.c_str());
}

// ---------------------------------------------------------------------------
// Actuadores (buzzer + LED)
// ---------------------------------------------------------------------------

void buzzerPatron(int veces, int msOn, int msOff) {
  for (int i = 0; i < veces; i++) {
    digitalWrite(BUZZER, HIGH);
    delay(msOn);
    digitalWrite(BUZZER, LOW);
    if (i < veces - 1) delay(msOff);
  }
}

void activarAlarma(String tipo) {
  if (activeAlarm == tipo) return;
  activeAlarm = tipo;
  Serial.printf("🔔 ALERTA activada: %s\n", tipo.c_str());

  // Reflejarlo en Supabase (solo si hay red). Los actuadores locales (buzzer/LED)
  // ya no dependen de la alarma: buzzer = cambio de posición, LED = cama vacía.
  if (WiFi.status() == WL_CONNECTED) {
    publicarAlerta(tipo);
    actualizarAlarmaDispositivo(true, tipo);
  }
}

void desactivarAlarma() {
  if (activeAlarm == "") return;
  Serial.printf("🔕 ALERTA resuelta: %s\n", activeAlarm.c_str());
  activeAlarm = "";

  if (WiFi.status() == WL_CONNECTED) {
    actualizarAlarmaDispositivo(false, "");
  }
}

// ---------------------------------------------------------------------------
// Pantalla ILI9341
// ---------------------------------------------------------------------------

// Etiquetas legibles en español (ASCII, sin tildes: la fuente ILI9341 de
// Adafruit_GFX no incluye caracteres acentuados). Mismas claves que la web.
String etiquetaPostura(String postura) {
  if (postura == "supina")      return "Boca arriba";
  if (postura == "lateral_izq") return "Lado izquierdo";
  if (postura == "lateral_der") return "Lado derecho";
  if (postura == "fuera_cama")  return "Fuera de cama";
  return postura; // fallback: muestra la clave tal cual
}

String etiquetaAlerta(String tipo) {
  if (tipo == "empty_bed")      return "Cama vacia";
  if (tipo == "stationary")     return "Posicion prolongada";
  if (tipo == "temp_variation") return "Variacion de temperatura";
  if (tipo == "offline")        return "Sin conexion";
  return tipo;
}

// Devuelve HH:MM:SS desde el reloj NTP, o "--:--:--" si aún no sincronizó.
String horaActual() {
  struct tm t;
  if (!getLocalTime(&t, 0)) return "--:--:--";
  if (t.tm_year < 120) return "--:--:--"; // año < 2020 = reloj sin ajustar
  char buf[16];
  snprintf(buf, sizeof(buf), "%02d:%02d:%02d", t.tm_hour, t.tm_min, t.tm_sec);
  return String(buf);
}

void dibujarPantalla(String postura, float temp, float hum, String tipoAlerta) {
  tft.fillScreen(ILI9341_BLACK);

  // Título.
  tft.setTextSize(3);
  tft.setTextColor(ILI9341_CYAN, ILI9341_BLACK);
  tft.setCursor(8, 8);
  tft.print("BedSense");

  // Posición actual (valor en su propia línea para que quepa completo).
  tft.setTextSize(2);
  tft.setTextColor(ILI9341_WHITE, ILI9341_BLACK);
  tft.setCursor(8, 52);
  tft.print("Posicion actual:");
  tft.setTextColor(ILI9341_GREEN, ILI9341_BLACK);
  tft.setCursor(8, 72);
  tft.print(etiquetaPostura(postura));

  // Hora actual.
  tft.setTextColor(ILI9341_WHITE, ILI9341_BLACK);
  tft.setCursor(8, 104);
  tft.print("Hora actual: ");
  tft.setTextColor(ILI9341_YELLOW, ILI9341_BLACK);
  tft.print(horaActual());

  // Temperatura / humedad.
  tft.setTextColor(ILI9341_WHITE, ILI9341_BLACK);
  tft.setCursor(8, 132);
  if (temp > -100.0f) {
    tft.print("T:");
    tft.print(temp, 1);
    tft.print("C  H:");
    tft.print(hum, 0);
    tft.print("%");
  } else {
    tft.print("T:--  H:--");
  }

  // Alerta (valor en su propia línea).
  tft.setCursor(8, 164);
  tft.print("Alerta: ");
  if (tipoAlerta != "") {
    tft.setTextColor(ILI9341_RED, ILI9341_BLACK);
    tft.print(etiquetaAlerta(tipoAlerta));
  } else {
    tft.setTextColor(ILI9341_GREEN, ILI9341_BLACK);
    tft.print("Sin alertas");
  }
}

// ---------------------------------------------------------------------------
// Setup / loop
// ---------------------------------------------------------------------------

void setup() {
  Serial.begin(115200);
  delay(500);

  pinMode(LED_STATUS, OUTPUT);
  pinMode(BUZZER, OUTPUT);
  digitalWrite(LED_STATUS, LOW);
  digitalWrite(BUZZER, LOW);

  analogReadResolution(12); // ADC 12 bits → 0..4095

  // Sensor de temperatura/humedad.
#if TH_SENSOR == 0
  Wire.begin(AHT_SDA, AHT_SCL);
  if (aht.begin()) {
    Serial.println("AHT20 OK");
  } else {
    Serial.println("AHT20 NO encontrado (¿cableado SDA 21 / SCL 22?).");
  }
#else
  dht.begin();
  Serial.println("DHT iniciado (pin 27).");
#endif

  // Pantalla — autotest al arrancar: si ves parpadear ROJO → VERDE → AZUL,
  // el cableado + alimentación + SPI están bien. Si queda todo blanco, el
  // controlador no recibe comandos SPI (cableado CS/DC/MOSI/SCK o reset).
  // Si queda todo negro, es retroiluminación (LED/BL) o alimentación (3V3).
  SPI.begin(TFT_SCK, TFT_MISO, TFT_MOSI, TFT_CS); // SPI explícito en VSPI
  pinMode(TFT_RST, OUTPUT);
  digitalWrite(TFT_RST, HIGH);
  delay(10);
  digitalWrite(TFT_RST, LOW);   // pulso de reset manual (muchos módulos lo necesitan)
  delay(10);
  digitalWrite(TFT_RST, HIGH);
  delay(120);
  tft.begin();
  tft.setRotation(1); // paisaje
  tft.fillScreen(ILI9341_RED);    delay(400);
  tft.fillScreen(ILI9341_GREEN);  delay(400);
  tft.fillScreen(ILI9341_BLUE);   delay(400);
  tft.fillScreen(ILI9341_BLACK);
  tft.setTextSize(2);
  tft.setTextColor(ILI9341_WHITE, ILI9341_BLACK);
  tft.setCursor(8, 8);
  tft.print("Iniciando...");

  Serial.println("\n=== BedSense - firmware unificado (T/H + ILI9341) ===");
  Serial.printf("Dispositivo: %s\n", DEVICE_ID);

  conectarWiFi();
  if (WiFi.status() == WL_CONNECTED) {
    leerSettings();
    // Sincroniza el reloj con NTP para poder mostrar "Hora actual" en pantalla.
    configTime(GMT_OFFSET_S, DAYLIGHT_OFFSET_S, "pool.ntp.org", "time.google.com");
  }

  postureStartMs = millis();
}

void loop() {
  // Reconectar si se cayó la red.
  if (WiFi.status() != WL_CONNECTED) {
    dibujarPantalla(currentPosture, -999, -1, "offline");
    conectarWiFi();
    return;
  }

  // --- Leer sensores ---------------------------------------------------------
  int p[6];
  for (int i = 0; i < 6; i++) p[i] = leerFsr(FSR_PINS[i]);

  float temp = -999.0f, hum = -1.0f;
  if (!leerTH(temp, hum)) {
    // Conserva la última lectura válida para no enviar -999/-1 a la web.
    temp = lastTemp;
    hum  = lastHum;
    Serial.println("Error leyendo T/H; se reenvía la última lectura válida.");
  } else {
    lastTemp = temp;
    lastHum  = hum;
  }

  String postura = detectarPostura(p);

  // --- Seguimiento de postura (confirmación + tiempo acumulado) --------------
  if (postura != currentPosture) {
    // Buzzer: pitido corto solo cuando ocurre un cambio de posición real (no con
    // la postura por defecto del arranque).
    if (postureReady) {
      buzzerPatron(1, 200, 0);
      Serial.printf("Cambio de posición: %s → %s\n", currentPosture.c_str(), postura.c_str());
    }
    currentPosture = postura;
    postureStartMs = millis();
    postureReady = true;
  }
  unsigned long tiempoMs = millis() - postureStartMs;
  unsigned long tiempoMin = tiempoMs / 60000UL;

  // --- Línea base de temperatura ---------------------------------------------
  if (!tempBaselineSet && temp > -100.0f) {
    tempBaseline = temp;
    tempBaselineSet = true;
  }

  // --- Detección de alertas --------------------------------------------------
  int total = 0;
  for (int i = 0; i < 6; i++) total += p[i];

  String tipoAlerta = "";
  if (postura == "fuera_cama") {
    tipoAlerta = "empty_bed";
  } else if (tempBaselineSet && temp > -100.0f && fabs(temp - tempBaseline) > umb.delta_temp_c) {
    tipoAlerta = "temp_variation";
  } else if (tiempoMin >= (unsigned long)umb.alert_min) {
    tipoAlerta = "stationary";
  }

  if (tipoAlerta != "") activarAlarma(tipoAlerta);
  else desactivarAlarma();

  // --- LED encendido solo si la cama está vacía -------------------------------
  digitalWrite(LED_STATUS, (postura == "fuera_cama") ? HIGH : LOW);

  // --- Pantalla: refresco ~1 vez/seg para que la hora avance ------------------
  if (millis() - lastDisplayMs >= 1000) {
    lastDisplayMs = millis();
    dibujarPantalla(postura, temp, hum, activeAlarm);
  }

  // --- Envío periódico -------------------------------------------------------
  if (millis() - lastSend < txIntervalMs) {
    delay(100);
    return;
  }
  lastSend = millis();

  Serial.print("Lectura: p1=");
  for (int i = 0; i < 6; i++) {
    Serial.print(p[i]);
    if (i < 5) Serial.print(", p");
  }
  Serial.printf(" | temp=%.1f C | hum=%.1f %% | postura=%s\n", temp, hum, postura.c_str());

  // El resultado del envío se refleja en la web (estado obsoleto / alertas); los
  // actuadores locales ya no dan feedback de envío.
  enviarLectura(p, temp, hum, postura);
}
