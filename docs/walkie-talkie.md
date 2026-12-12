# Transhare · Chat y walkie-talkie por Wi‑Fi

Propuesta para una sesión entre dos móviles con la app en primer plano. Los dos
pueden enviar texto y hablar por turnos. El descubrimiento y el tráfico deben
funcionar con Bluetooth y datos móviles desactivados, Wi‑Fi encendido y ambos
dispositivos sin asociar a un punto de acceso. Sin servidor, router ni hotspot.

## Probar el chat de texto

Instalar una compilación nativa reciente en ambos móviles. Expo Go carece
del módulo y la web solo permite explorar la interfaz. En iOS comprobar que
el perfil de firma incluye la capacidad Wi‑Fi Aware.

Elegir un nombre distinto en cada móvil, pulsar **Entrar** y después
**Conectar otro móvil**. Mantener ambas apps en primer plano.

| Dispositivos | Cómo establecer el enlace |
| --- | --- |
| Dos iPhone con iOS 26+ | En uno pulsar **Mostrar PIN de iOS** y en el otro **Vincular con otro iPhone**. Completar el asistente del sistema una vez. Después, pulsar **Crear sesión** y seleccionar el dispositivo autorizado. En el otro pulsar **Buscar sesión** y elegir al anfitrión. |
| Dos Android con Android 14+ | Pulsar **Crear sesión** en uno. En el otro, **Buscar sesión**, elegir la sesión por sus cuatro caracteres e introducir la clave temporal de 12 dígitos. La sesión usa una clave compartida de Wi‑Fi Aware independiente del identificador anunciado. |
| iPhone y Android, experimental | Usar el iPhone como anfitrión. Pulsar **Mostrar PIN de iOS** y buscar el dispositivo desde Android. Introducir el PIN cuando lo solicite. Tras vincular, crear la sesión en el iPhone, autorizar el Android y volver a buscar desde Android. Requiere emparejamiento NAN y verificación compatibles. El rol inverso no está implementado. |

Cuando aparezca **Abrir chat**, pulsarlo en ambos móviles. Probar lo siguiente.

1. Dejar un móvil en **General** y cambiar el otro a **Ruta**. Enviar desde
   **Ruta** un texto con acentos y emojis. Comprobar que aparece «Entregado»
   y que **General** sigue vacío.
2. Cambiar el receptor a **Ruta**. El mensaje debe aparecer una sola vez con
   el nombre del remitente. Responder y repetir la prueba en **Equipo**.
3. Volver a **Wi-Fi Aware** y regresar al chat. La conexión sigue activa.
   Pulsar **Desconectar** para cerrarla. Comprobar que se desactiva el envío.

Los canales son filtros locales de una misma sesión entre dos móviles.
El receptor guarda los últimos 100 mensajes de cada canal en memoria,
aunque tenga otro abierto. Una conexión nueva reinicia historiales y borradores.
«Entregado» indica que la otra app recibió el texto, aunque aún no lo haya leído.
El micrófono permanece desactivado.

Un vínculo guardado no implica conectividad. El módulo restringe el tráfico
al enlace Aware y el diagnóstico envía un reto cada segundo. Solo muestra
«Conectado» tras recibir un eco válido. Los milisegundos incluyen el paso por
JavaScript. El identificador corto distingue sesiones y el alias lo declara
el otro usuario. Ninguno acredita la identidad personal.

El registro en memoria conserva los últimos 40 eventos mientras la app
siga abierta. Las claves no se incluyen en el registro. Tras ocho segundos sin
respuesta se cierra el enlace. El descubrimiento y la negociación caducan a los
dos minutos. Pasar la app a segundo plano cierra la sesión.

Las pruebas con `node --test modules/wifi/tests/*.test.mjs` verifican el
protocolo en memoria. Sigue pendiente medir la compatibilidad con móviles reales.

## Decisión y límite de compatibilidad

Probar **Wi‑Fi Aware (NAN)** en los dos extremos. Cada móvil publica o busca el
mismo servicio. La sesión solo está lista cuando los dos han intercambiado datos
por el enlace Aware. El primer hito es demostrarlo en **iPhone ↔ Android**.

| Pareja | Primera opción | Si Aware no funciona |
| --- | --- | --- |
| iPhone ↔ Android | Wi‑Fi Aware con emparejamiento compatible | Informar del motivo y permitir reintentar. Sin alternativa automática. |
| iPhone ↔ iPhone | Wi‑Fi Aware | Evaluar más adelante el modo P2P de Network.framework exclusivo de Apple. |
| Android ↔ Android | Wi‑Fi Aware | Evaluar Wi‑Fi Direct más adelante, solo para Android. |

El Wi‑Fi Direct de Android y el Wi‑Fi P2P propio de Apple no se entienden entre
sí. [Apple describe las dos opciones de iOS](https://developer.apple.com/documentation/technotes/tn3111-ios-wifi-api-overview).
[Nearby Connections](https://developers.google.com/nearby/connections/overview)
elige entre varias tecnologías y [puede usar un hotspot en iOS](https://developers.google.com/nearby/connections/swift/get-started).
Queda fuera de esta propuesta. Cualquier transporte futuro tendrá que pasar la
misma prueba de aislamiento y autenticación antes de habilitarse.

### Comprobaciones al abrir el canal

- **iOS**. Usar iOS 26 o posterior en iPhone compatible (Apple indica iPhone 12
  en adelante). Comprobar `WACapabilities.supportedFeatures` en ejecución.
  Configurar `com.apple.developer.wifi-aware` para publicar y suscribirse,
  declarar `WiFiAwareServices` y comprobar la firma del binario.
  [Guía de Apple](https://developer.apple.com/videos/play/wwdc2025/228/).
- **Android**. Para el prototipo con emparejamiento, partir de Android 14
  (API 34). Comprobar `FEATURE_WIFI_AWARE`, permisos, `WifiAwareManager.isAvailable`
  y [`isAwarePairingSupported()`](https://developer.android.com/reference/android/net/wifi/aware/Characteristics#isAwarePairingSupported()).
  La disponibilidad puede cambiar mientras se usa la app. Aware básico desde
  Android 8 no garantiza el emparejamiento.
- **En ambos**. Distinguir hardware incompatible, Wi‑Fi desactivado, permiso
  denegado, servicio temporalmente ocupado, emparejamiento fallido y enlace sin
  respuesta. Si solo se deniega el micrófono, conservar texto y escucha.

## Primera prueba en móviles físicos

1. Instalar compilaciones con el código nativo y el paquete JS local para que la
   prueba sea independiente de Metro. Desactivar Bluetooth desde Ajustes, los
   datos móviles y los hotspots. Comprobar que ninguno está conectado a una WLAN.
2. En el iPhone, **Crear sesión** publica `_transhare._udp`. En el Android,
   **Buscar sesión** busca el servicio. Verificar selección, PIN y autorización en ambos.
   Repetir invirtiendo los roles, con dos iPhone y con dos Android.
3. Establecer la ruta de datos segura de Aware. Enviar un reto aleatorio en
   cada dirección y comprobar ambas respuestas por UDP. Registrar por separado
   descubrimiento, emparejamiento, apertura de ruta y primer paquete recibido.
   [Hay casos documentados de emparejamiento sin ruta funcional](https://developer.apple.com/forums/thread/790195).
4. Antes de integrar el micrófono, enviar paquetes sintéticos de 640 bytes cada
   20 ms durante un minuto por sentido. Medir pérdida, variación de llegada y
   tiempo de ida y vuelta. Probar desconexión, regreso al alcance y reapertura
   sin aceptar paquetes de la sesión anterior.
5. Registrar modelos, versiones, roles y resultados de cada fase, sin guardar
   PIN, mensajes ni audio. Repetir tres veces por combinación. Si la pareja
   mixta falla, aislar en qué fase y limitar la compatibilidad publicada a las
   parejas verificadas. No dar por resuelto el requisito multiplataforma.

## Arquitectura en Expo SDK 58

El módulo `modules/wifi` gestiona el enlace UDP y expone eventos a JavaScript.
`WifiProvider` comparte una sesión entre el chat y la pantalla de conexión.
La pantalla de chat está en `src/app/index.tsx`.
Declarar permisos, servicios y capacidades mediante configuración de Expo y un
config plugin. Usar una [compilación con el módulo nativo](https://docs.expo.dev/develop/development-builds/introduction/).

| Capa | Responsabilidad |
| --- | --- |
| React Native | Crear sesión, unirse, mostrar estado y mensajes, mantener pulsado para hablar y soltar para escuchar. |
| Interfaz del módulo | Operaciones `getCapabilities`, `host`, `join`, `sendText`, `startTalking`, `stopTalking`, `disconnect`. Eventos de sesión, turno, mensaje, entrega y error. |
| Swift | [DeviceDiscoveryUI](https://developer.apple.com/documentation/devicediscoveryui) para el emparejamiento con `DevicePairingView` y `DevicePicker`. [Network.framework](https://developer.apple.com/documentation/wifiaware/connecting-paired-devices) con extremos Aware para UDP. Audio con AVAudioSession y AVAudioEngine. |
| Kotlin | [WifiAwareManager](https://developer.android.com/develop/connectivity/wifi/wifi-aware), [emparejamiento](https://developer.android.com/reference/android/net/wifi/aware/DiscoverySession), WifiAwareNetworkSpecifier y ConnectivityManager. Asociar el socket UDP a la Network Aware, respetando la interfaz IPv6 y el puerto del par. Audio con AudioRecord y AudioTrack. |

El código nativo gestiona los sockets. JavaScript comprueba la conexión,
procesa el texto y gestiona las confirmaciones y los reintentos. El módulo comprueba que la conexión pertenece
al dispositivo autorizado y se cierra si se pierde la ruta Aware.

## Protocolo propuesto

Un servicio UDP bidireccional para reducir el número de rutas que hay que
negociar. Usar el cifrado y la autenticación del enlace Aware, exigir
emparejamiento y restringir la sesión al par elegido. No anunciar mensajes ni
identificadores personales. Solo una conexión activa por móvil.

- **Sesión**. Intercambiar versión, identificadores aleatorios nuevos y formato
  de audio en `HELLO`. Confirmar en ambos sentidos antes de habilitar el chat.
  Cada paquete lleva versión, sesión, tipo y número de secuencia. Descartar
  paquetes de otra sesión o de un origen distinto.
- **Texto y control**. Confirmación por identificador, supresión de duplicados
  y reintentos limitados. Volver a confirmar los duplicados. Mostrar «entregado»
  cuando la app receptora confirme el mensaje. Si se agotan los intentos,
  permitir reenvío. El prototipo admite hasta 1.024 bytes UTF‑8
  por datagrama. Reserva 160 para la cabecera y mide el texto serializado
  como JSON. Los paquetes de texto y confirmación llevan el prefijo `T1:`,
  ambos identificadores de sesión, canal y secuencia. Hay tres intentos
  automáticos en total. El reenvío manual conserva el mismo identificador.
- **Turno de palabra**. Quien crea el canal arbitra las dos solicitudes,
  incluida la suya. Solo concede un turno activo. El otro móvil muestra
  «Escuchando». Cada concesión identifica el turno y caduca si no se renueva.
  Al soltar, cortar el micrófono inmediatamente y liberar el turno. Si la
  concesión llega después de soltar, devolverla sin activar el micrófono.
- **Voz**. Enviar solo durante el turno concedido. Empezar con PCM mono de
  16 bits a 16 kHz, en tramas de 20 ms (640 bytes, 256 kbit/s antes de
  cabeceras). Incluir turno, secuencia y marca de tiempo. Empezar con 60 ms
  de búfer de reproducción, descartar tramas tardías y no retransmitir voz.
  Evaluar Opus si las medidas justifican la dependencia. No guardar audio.
- **Interrupciones**. Al perder la ruta, pasar a segundo plano o recibir una
  interrupción de audio, detener la captura y liberar el turno. Al volver,
  comprobar el enlace y exigir una pulsación nueva. Nunca reactivar el micro
  automáticamente.

## Criterios para la prueba de voz

Medir el tiempo desde la pulsación hasta la concesión del turno y, por separado,
la latencia de micrófono a altavoz con una grabación externa. Objetivo inicial
de latencia de voz inferior a 250 ms en el percentil 95 a corta distancia.
Probar pulsaciones simultáneas, pérdida de la liberación de turno, texto
durante la voz y bloqueo de pantalla. El canal debe recuperarse sin duplicar
mensajes ni dejar un micrófono abierto. Grupos y escucha en segundo plano
quedan fuera del primer prototipo.
