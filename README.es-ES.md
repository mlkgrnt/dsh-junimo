# dsh-junimo

[简体中文](README.md) · [繁體中文](README.zh-Hant.md) · [English](README.en-US.md) · **Español**

Un plugin de DeepSeek Harness que aporta 43 herramientas de control a *Stardew Valley*, además de las comprobaciones de despliegue y la gestión del ciclo de vida del juego que la capa MCP no puede alcanzar.

> Las convenciones de desarrollo y mantenimiento para agentes de IA están en [AGENTS.md](AGENTS.md).

## Descripción general

Este repositorio es un **bundle de dsh**. Actúa en la capa de profile de [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).

La lógica del juego no se implementa aquí. Las 43 herramientas provienen de `junimo-mcp.exe` (OCaml, archivo único) distribuido por [Junimo-MCP](https://github.com/mlkgrnt/Junimo-MCP), conectado mediante el protocolo MCP sobre stdio por el `@deepseek-ai/dsh-mcp-client` oficial y expuesto al modelo como `mcp__junimo__<herramienta>`. **Este repositorio no modifica ni una línea de Junimo-MCP.**

El plugin asume cuatro responsabilidades:

1. Montar el puente MCP y exponer un servicio `junimoPaths` como única fuente de verdad del ejecutable y del directorio de skills
2. Inyectar disciplina operativa de Stardew en el prompt del sistema, evitando los errores habituales de sincronización y de guardado
3. Registrar 4 herramientas nativas: diagnóstico, foco de ventana, lanzamiento del juego y carga de partida
4. Registrar un **panel de calendario de estación** de solo lectura en la barra lateral derecha de la interfaz web de dsh

El punto 3 no puede hacerlo ninguna herramienta MCP: el mod se ejecuta dentro del proceso del juego, así que no puede iniciar su propio proceso ni traer su propia ventana al frente. El punto 4 se implementa con una ruta en el host más un bundle de cliente ya compilado; ver «[Panel del calendario de estación](#panel-del-calendario-de-estación)».

`junimo-mcp.exe` va incluido (`bin/`, v3.4.1, 6 MB). Basta con instalar el plugin; no hay que descargar ningún binario aparte.

## Arquitectura

```
modelo ──mcp__junimo__*──▶ dsh-mcp-client ──stdio──▶ junimo-mcp.exe ──HTTP──▶ mod ejecutor ──▶ juego
                                 ▲                          ▲
                          montado por dsh-junimo      reutilizado tal cual, sin modificar
                          + 4 herramientas nativas
```

| Componente | Lo aporta | Notas |
|---|---|---|
| 43 herramientas de juego | `@deepseek-ai/dsh-mcp-client` + ejecutable incluido | Percepción, movimiento, interacción, menús, tareas agrícolas, cofres, social, festivales, sustento |
| 4 herramientas nativas | Este plugin | `junimo_doctor` / `junimo_focus` / `junimo_game_launch` / `junimo_load_save` |
| Disciplina de prompt | Este plugin | Sección del prompt del sistema `junimo:rules`, unos 1000 caracteres |
| Skill incluida | `@deepseek-ai/dsh-skill-filesystem` | `skills/junimo/`, se carga bajo demanda, sin coste de contexto permanente |
| Documentación de referencia | Este plugin | `reference/game-semantics.md`, con tabla rápida de herramientas y límites conocidos |
| Panel del calendario | Este plugin | Panel de solo lectura en la barra derecha: ruta del host `GET /junimo/panel` + `client/index.js` ya compilado |

> **El ejecutable se ejecuta desde una copia fuera del paquete (desde 0.5.1)**: el ejecutable incluido se copia a `%LOCALAPPDATA%\dsh-junimo\runtime\<versión>-<sha12>\` y `dsh-mcp-client` usa ese directorio como `cwd`. Un `junimo-mcp.exe` en ejecución ya no bloquea `node_modules\dsh-junimo`, así que pnpm puede reinstalar este plugin al instalar, actualizar o quitar otros plugins (antes: `ERR_PNPM_EPERM`).

## Requisitos

| Elemento | Requisito |
|---|---|
| Sistema operativo | Windows (el núcleo, el plugin y el mod tienen cada uno una situación distinta — ver [Plataformas compatibles](#plataformas-compatibles)) |
| dsh | `>= 0.2.1-rc.2` (declarado en `package.json`, en `dsh.engines`) |
| Juego | Stardew Valley 1.6.x |
| SMAPI | 4.x (`junimo_game_launch` lo usa para iniciar el juego) |
| Shell POSIX | bash de Git for Windows o WSL, usado para lanzar el juego. Si falta, se recurre a `cmd`: el juego arranca igual, pero aparece una ventana de consola de SMAPI adicional |
| Mod ejecutor | [JunimoBridge](https://github.com/mlkgrnt/junimo-bridge) **v0.4.0**, instalado en `Mods/JunimoBridge/` (puerto 7850); [NagiBridge-Remix](https://github.com/pendel001/NagiBridge-Remix) también sirve (`Mods/NagiBridge/`, 7842) |

Los pasos de instalación de SMAPI y del mod están en el [AGENTS.md de Junimo-MCP](https://github.com/mlkgrnt/Junimo-MCP/blob/main/AGENTS.md).

> [JunimoBridge](https://github.com/mlkgrnt/junimo-bridge) tiene licencia MIT (es el repositorio hermano de este proyecto: solo los endpoints que usamos de verdad, con payloads alineados a NagiBridge). NagiBridge-Remix se distribuye bajo PolyForm Noncommercial 1.0.0; el uso personal y no comercial es gratuito. Este proyecto no incluye código de ningún mod. El NagiBridge original y Remix usan UniqueID distintos, así que tener ambos instalados hace que compitan por el puerto 7842: saca el directorio antiguo antes de cambiar.

## Instalación

```bash
# checkout local
dsh plugin --profile web add link:/path/to/dsh-junimo

# o desde npm (recomendado: versiones inmutables)
dsh plugin --profile web add dsh-junimo
```

> Requiere **DSH 0.3.0-rc.2+ o 0.4.0-alpha.1** (declarado en `engines.dsh`: `^0.3.0-rc.2 || ^0.4.0-alpha.1`; en versiones anteriores de DSH usa 0.4.6 o anterior).

> También puedes instalarlo desde GitHub (sigue `main`): `dsh plugin --profile web add github:mlkgrnt/dsh-junimo`. Instalar desde npm te da **versiones inmutables**: `pnpm install` nunca te devuelve a un commit antiguo.
`dsh plugin add` inicializa el profile y añade este paquete a `dsh.profile.bundles`. Surte efecto tras reiniciar dsh.

Tras instalar, ejecuta `junimo_doctor` para comprobar toda la cadena. Informa la ruta y la versión del ejecutable, el estado del puerto 7850, la respuesta del mod, la disponibilidad de la partida, la integridad de los archivos de SMAPI y del mod ejecutor, y las líneas de error del log de SMAPI.

> Si al instalar desde GitHub te avisa de que un script de compilación no está autorizado, añade la clave de paquete que te indique pnpm a `allowBuilds` en el `pnpm-workspace.yaml` del profile. Este paquete no tiene paso de compilación, así que rara vez ocurre.

## Configuración

### Variables de entorno

| Variable | Valor por defecto | Función |
|---|---|---|
| `JUNIMO_MCP_BIN` | `bin/junimo-mcp.exe` incluido | Sustituye el ejecutable incluido; útil para actualizar, revertir o usar un binario propio |
| `STARDEW_GAME_DIR` | detección automática | Directorio que contiene `Stardew Valley.exe`; si no se define, se prueban las bibliotecas de Steam y las rutas habituales |
| `STARDEW_API_URL` | `http://localhost:7850` | Endpoint del mod. Debe ser `localhost`; el sistema rechaza `127.0.0.1` |
| `STARDEW_AUTO_MENU` | `1` | Se pasa al ejecutable: responde automáticamente a diálogos sin opciones |
| `STARDEW_AUTO_EVENT` | sin definir | Se pasa al ejecutable: omite automáticamente eventos de la historia, desactivado por defecto |

El resto de variables del ejecutable (`STARDEW_HTTP`, `STARDEW_SETTLE`, etc.) están documentadas en el README de Junimo-MCP y también se pueden pasar mediante `env` en `cordis.patch.yml`.

### Sobrescribir los valores del plugin

El `cordis.patch.yml` de un profile sobrescribe las filas del plugin por `id`. Un patch reemplaza `config` por completo, así que hay que repetir todas las claves:

```yaml
- insert:
    - id: junimo-mcp
      name: '@deepseek-ai/dsh-mcp-client'
      inject: [junimoPaths]
      config:
        serverName: junimo
        transport: stdio
        command: 'D:\tools\junimo-mcp.exe'
        args: []
        env: { STARDEW_API_URL: 'http://localhost:7850' }
        cwd: 'D:\tools'
        toolCallTimeoutMs: 180000
        failOnStartupError: true
```

### Configurar desde la aplicación (0.5.0+)

**Plugins → dsh-junimo → Configuración** tiene cuatro campos. Son volátiles: guardar surte efecto sin recargar el plugin.

| Campo | Significado |
|---|---|
| Directorio del juego | Directorio con `Stardew Valley.exe`; vacío = detección automática (como `STARDEW_GAME_DIR`) |
| junimo-mcp.exe | Ruta del ejecutable; vacío = el incluido (como `JUNIMO_MCP_BIN`) |
| Dirección del puente | Por defecto `http://localhost:7850` (como `STARDEW_API_URL`; debe ser localhost) |
| Inicio automático | Arrancar el juego al iniciar DSH (se omite si el puerto ya escucha); desactivado por defecto |

**Ajustes → Stardew**: resumen del doctor (incluye una sección Entorno: versión de DSH / versión del plugin / compatibilidad con `engines.dsh`) y botones de **Iniciar / Cargar partida (la más reciente, slot 0) / Pausar reloj (alternar)**.

Rutas del host: `GET /junimo/settings`, `POST /junimo/action`, `GET /junimo/panel`.

## Herramientas

### Herramientas nativas

| Herramienta | Función |
|---|---|
| `junimo_doctor` | Diagnóstico de la cadena. Solo lectura, no repara nada. Conviene llamarla antes de tocar el juego |
| `junimo_focus` | Trae la ventana al frente. **Con JunimoBridge >=0.3.0 el control en segundo plano está activo por defecto y el juego sigue siendo controllable minimizado**; solo hace falta para depurar el foco o con el ejecutor antiguo NagiBridge |
| `junimo_game_launch` | Inicia el juego mediante `StardewModdingAPI.exe` y espera respuesta en el 7850; no hace nada si ya está en marcha. SMAPI es un programa de consola y se cierra al instante si se lanza directamente, así que se inicia primero a través de bash y solo se recurre a `cmd` si no hay bash |
| `junimo_load_save` | Enfoca la ventana → pulsa Load → pulsa la ranura → sondea hasta `worldReady`; reintenta la ronda completa si falla |

Lo difícil de `junimo_load_save` es el momento, no las coordenadas. `TitleMenu.receiveLeftClick` descarta clics en silencio durante los fundidos y las transiciones, así que la implementación es «esperar a que la interfaz se estabilice → pulsar → decidir con `worldReady` → reintentar la ronda completa». Las coordenadas corresponden a la pantalla de título en modo ventana a 1280×720.

### Herramientas puenteadas

La lista completa de las 43 herramientas `mcp__junimo__*`, con argumentos y advertencias, está en [`reference/game-semantics.md`](./reference/game-semantics.md).

Entre ellas, `choose` de `story` es de dos fases dentro de `junimo-mcp.exe`: la ruta por defecto registra primero la respuesta en el juego y, si la pantalla no avanza, envía automáticamente un clic real de seguimiento. Verificado en partida real (evento de adopción de mascota): tras elegir, el evento avanzó a la escena siguiente. Quien llama no necesita, y no debe, enviar un segundo clic.

## Panel del calendario de estación

El plugin registra un panel de solo lectura, **Calendario de estación**, en la **barra lateral derecha** de la interfaz web de dsh, de modo que el estado actual del juego queda junto a la conversación mientras observas jugar al modelo.

![Panel del calendario](./docs/panel.jpg)

Abre la barra lateral derecha (`Ctrl+Shift+B`) y elige «季历». El panel tiene tres partes:

| Parte | Contenido |
|---|---|
| Tarjeta de estación | Estación, año, fecha, día de la semana, número de semana, icono del tiempo, hora del juego y una barra de progreso del día |
| Calendario | Una rejilla de 4×7 con los 28 días de la estación; los fines de semana van sombreados, hoy aparece resaltado y los festivales —también los ya pasados— quedan marcados |
| Tarjeta de estado | Nombre del jugador, ubicación y coordenadas, orientación, barras de vida y energía, oro, objeto en mano, inventario (con el agua de la regadera); además, el tipo de menú cuando hay uno abierto y un aviso mientras transcurre un evento guionizado |

Debajo del calendario muestra también el **próximo festival y su cuenta atrás** (por ejemplo «Noche de los Espíritus · Otoño 27, en 5 días»).

### De dónde salen los datos

El navegador **no puede llegar** a `http://localhost:7850`: la página de escritorio se ejecuta bajo el esquema `dsh-app://`, así que una llamada directa es a la vez de otro origen y queda bloqueada por ese esquema. Por eso el plugin hace de proxy desde **dentro del proceso anfitrión**:

```
navegador ──GET /junimo/panel──▶ host de dsh (ruta webServer de este plugin) ──HTTP──▶ mod ejecutor /state ──▶ juego
```

`src/panel.js` convierte el estado en chino que el mod ofrece al modelo en un DTO pequeño que el front end puede pintar directamente: todos los campos numéricos se normalizan (el mod devuelve `null` o cadenas en algunas fases) y los campos ausentes se degradan a valores vacíos en lugar de lanzar una excepción.

El front end consulta cada 5 segundos con un `AbortSignal`, que se cancela en cuanto el panel se desmonta.

### Degradación

El panel es una superficie de observación, así que un error nunca debe devolver al navegador una respuesta rota: la ruta siempre responde 200 con JSON representable.

| Situación | Comportamiento |
|---|---|
| Juego no iniciado / mod no cargado | La cabecera se atenúa, el calendario sigue pintándose para la estación actual y la tarjeta de estado explica que el juego no responde |
| En la pantalla de título, sin partida cargada | Igual que arriba, marcado como aún sin partida |
| El mod agota el tiempo de espera | Sigue devolviendo 200, con un campo `error` (2,5 s por defecto; un menú modal puede bloquear el mod) |

### Solo se registra en el profile web

La ruta del panel se registra **bajo demanda** dentro de `ctx.inject(['webServer'])`, no en el `inject` de nivel superior del plugin. Los profiles headless y tui no tienen el servicio `webServer`; declarar la dependencia arriba impediría que el plugin entero —incluido el puente de 43 herramientas y la sección de prompt— se activara. Con la inyección bajo demanda, la ausencia del servicio solo desactiva esta ruta.

El bundle de cliente se declara con el campo `dsh.client` de `package.json` (`platform: web`) y depende de `dsh-client-ui-renderer` / `dsh-client-ui-tool` / `dsh-client-ui-sidebar-right`; `client/index.js` es un artefacto ya compilado, así que no se construye nada al instalar.

## Mantenimiento

### Sincronizar el ejecutable incluido

```bash
node scripts/sync-binary.mjs          # toma la última release de Junimo-MCP
node scripts/sync-binary.mjs v3.4.1   # o fija un tag concreto
```

El script descarga el ejecutable y el SHA-256 oficial, los verifica localmente y solo entonces sobrescribe `bin/`, actualizando a la vez `bin/BUNDLED_VERSION`. Después hay que hacer `git add bin/` y commit.

La versión incluida actualmente está en `bin/BUNDLED_VERSION`.

## Desarrollo

### Estructura

```
src/index.js    Entrada del plugin: servicio junimoPaths, sección de prompt, registro de las 4 herramientas
src/paths.js    Resolución y sondeo del ejecutable / directorio del juego / recursos del paquete
src/api.js      Cliente HTTP mínimo para el mod ejecutor (comprobación y apoyos de sincronización)
src/doctor.js   Comprobaciones y renderizado de junimo_doctor
src/game.js     Foco, lanzamiento, carga de partida
src/panel.js    DTO del panel: convierte el /state del mod en algo que el front end pinta directamente
client/index.js Bundle de cliente del panel (ya compilado, el host lo sirve tal cual)
docs/           Capturas usadas por los README
skills/         Skill incluida
reference/      Documentos largos que se leen bajo demanda
scripts/        Scripts de mantenimiento
test/           Scripts de humo y de verificación en máquina real
```

El código es ESM JavaScript puro, sin paso de compilación: `src/*.js` es el artefacto publicado.

### Pruebas

```bash
node test/smoke.mjs                    # humo sin conexión, no necesita el juego ni un host dsh
node test/verify-load-save.mjs         # máquina real: lanza el juego, carga partida, verifica worldReady
node test/verify-load-save.mjs --existing   # si el juego ya está abierto, solo verifica la carga

node test/panel-dto.mjs                # DTO del panel: toda entrada malformada degrada a «sin conexión»
node test/client-bundle.mjs            # aserciones de estructura y de renderizado del bundle de cliente
node test/render-panel.mjs out.html dark  # genera una vista previa estática (light | dark | offline)
```

La prueba de humo sin conexión verifica el servicio `junimoPaths`, la sección de prompt, el registro de las 4 herramientas, el escapado del comando de lanzamiento y la ruta del panel (GET 200 / POST 405), y ejecuta `junimo_doctor` una vez. Depende de un stub local de `node_modules/@deepseek-ai/dsh-tools` para poder ejecutarse con Node directamente; en un despliegue real ese paquete lo aporta el host de dsh.

### Verificación dentro de dsh

```bash
dsh plugin --profile <name> add link:/path/to/dsh-junimo
dsh --profile <name> --dump-config | grep -A8 junimo   # confirma que las tres capas entraron en el bundle
dsh --profile <name> --no-open                          # arranca; "entries did not activate" indica un problema
```

## Plataformas compatibles

El plugin hoy **solo funciona en Windows**, pero las razones se reparten en tres capas en lugar de ser un bloque macizo. Distinguirlas importa a la hora de estimar el esfuerzo de portarlo:

| Capa | Situación | Evidencia |
|---|---|---|
| Núcleo OCaml (lo que contiene `junimo-mcp.exe`) | **Multiplataforma, con artefactos publicados para macOS / Linux** | Sus dependencias son solo `yojson` + `unix` y el código no tiene ramas por plataforma; CI supera todas las aserciones sin juego en runners Linux / macOS / Windows; cada artefacto se vuelve a probar en su plataforma antes de publicarse |
| Este plugin (lanzamiento de procesos, foco de ventana, sondeo de rutas) | **Solo Windows** | El foco usa user32, el lanzamiento pasa por PowerShell y bash, y las bibliotecas de Steam se buscan por letra de unidad |
| Mod ejecutor | **Parcialmente solo Windows** | **JunimoBridge** inyecta la entrada dentro del proceso mediante un parche a `InputState.UpdateStates` (portable); Win32 solo se usa en `/focus` y para detectar el primer plano. **NagiBridge-Remix** es quien usa `keybd_event` / `mouse_event` en `/press_key` y `/click_tile`; su `/click` usa llamadas en proceso con menú abierto o `no_mouse` |

El plugin incluye solo el `junimo-mcp.exe` de Windows. Quien use macOS o Linux puede bajar el artefacto correspondiente de [Junimo-MCP Releases](https://github.com/mlkgrnt/Junimo-MCP/releases/latest) (`junimo-mcp-macos-arm64` / `junimo-mcp-linux-x86_64`) y apuntar `JUNIMO_MCP_BIN` hacia él: eso cubre la mayoría de las 43 herramientas. En sistemas que no son Windows, `junimo_doctor` muestra la URL de descarga de esa plataforma en lugar de un vago «no se encuentra el ejecutable».

Las herramientas **propias del plugin** `junimo_focus` / `junimo_game_launch` / `junimo_load_save` siguen siendo solo para Windows: son la razón de existir del plugin, y usarlas en otra plataforma implica añadir tú mismo la capa correspondiente (foco con `osascript` / `xdotool`, sondeo de rutas con el directorio de Steam de cada sistema). Ahí está el límite del port.

## Limitaciones conocidas

- **El plugin hoy solo funciona en Windows.** El foco de ventana, el lanzamiento de procesos y la carga de partida dependen de PowerShell y user32. Pero **Junimo-MCP ya ofrece binarios para macOS / Linux**, que puedes descargar y usar, o portar las tres herramientas del plugin según necesites.
- **Las coordenadas de carga asumen la pantalla de título a 1280×720.** Verificado en máquina real en modo ventana; otras resoluciones requieren recalcularlas, ver los comentarios de `src/game.js`.
- **El `junimo-mcp.exe` incluido es un artefacto de release de Junimo-MCP** (MIT). Este proyecto no incluye código de ningún mod.

## Licencia

MIT, ver [LICENSE](./LICENSE). El `junimo-mcp.exe` incluido y el mod ejecutor siguen cada uno su propia licencia.

---

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)
