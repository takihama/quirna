# ADR-0032: Presencia pública en X desde ahora, apuntada afuera de Argentina

## Status

accepted — 2026-09-25. **Enmienda [ADR-0031](./0031-primeros-usuarios-beta-cerrada.md)**:
se termina el stealth. El embudo (30 → 10 → 10 → 3), los tres segmentos, la
regla de decisión, el precio, la beta y la fecha de corte siguen exactamente
como se decidieron ahí. Cambia qué se puede mostrar en público y a quién se le
habla.
**§2 revertido el 2026-09-27**: Argentina ya no se excluye.

## Context

ADR-0031 mantuvo el stealth por dos motivos que convivían:

1. **Una restricción explícita del dueño** — "nada de divulgación pública
   todavía".
2. **El miedo a la copia** que había llevado a lanzar completo: un producto
   mostrado a medias, con IA, es barato de clonar.

Ninguno de los dos se sostiene en la forma en que quedó escrito:

- **La restricción es sobre el mercado argentino, no sobre la divulgación en
  general.** Lo que el dueño necesita evitar es que la marca se conozca y se
  mueva adentro de Argentina en esta etapa; que se conozca afuera no le genera
  ningún problema. ADR-0031 la tradujo como "nada público", que es más amplio
  de lo necesario.
- **El lanzamiento completo ya ocurrió.** Signup, precio, export firmado y cobro
  con Polar están en producción. No queda nada a medias que esconder, y las
  features —lo único copiable— ya se ven en el sitio.

Y el stealth tiene un costo que ADR-0031 no contó: **el cold email a los leads
de ZUR-73 y ZUR-80 llega desde una marca sin ninguna huella pública.** En un
producto que vende confianza y evidencia, lo primero que hace quien recibe el
mail es buscarnos. Una cuenta con historia y razonamiento visible convierte ese
mail en uno tibio. Además, el segmento A (equipos con agentes en producción)
vive en X — lo dice el propio ADR-0031.

## Decision

### 1. `@getquirna` publica desde ahora; el cold email sigue

X no reemplaza el outreach 1:1, lo complementa. Las 30 conversaciones de
ADR-0031 siguen siendo la meta y la única métrica que importa: X cuenta en la
medida en que produce conversaciones que entran a ese embudo, no por
seguidores ni interacciones.

### 2. La audiencia es de afuera de Argentina

> **Revertido 2026-09-27.** El dueño levantó la restricción: acepta el riesgo
> con su empleador. Argentina deja de estar excluida — se puede responder y
> publicar en español para el mercado local, además de en inglés. El inglés
> sigue siendo el idioma por defecto de `@getquirna` porque el segmento A
> (equipos con agentes en producción) es global. El frente presencial en
> Buenos Aires del segmento B de ADR-0031 vuelve a estar disponible, pero
> retomarlo es una decisión aparte que no se toma acá. El texto de abajo queda
> como registro de lo que se decidió el 2026-09-25.

- Todo lo público es **en inglés**.
- **Ningún contenido ni prospecto argentino**: nada de fintech argentina ni de
  casos locales, y la bio no declara ubicación.
- El frente **presencial en Buenos Aires** del segmento B de ADR-0031 (fintechs
  y exchanges locales, la cámara, los meetups) **queda sin efecto**. El
  segmento B se trabaja afuera, por LinkedIn y cold email.

Límite conocido: lo público es público. Esto controla **a quién se le habla**,
no quién lo ve; alguien en Argentina que busque la marca la va a encontrar. La
restricción se cumple no apuntando al mercado local, no escondiéndose.

### 3. Publicar no es lanzar

Product Hunt y Show HN (Capa 4 de [`plan-distribucion.md`](../plan-distribucion.md))
mantienen su disparador: 5-10 usuarios activos y un caso citable. La razón
nunca fue el secreto sino que es una bala única — sin audiencia propia el
algoritmo la entierra y no se repite. Sigue valiendo.

### 4. Qué se publica: la Capa 3, adelantada

La cuenta arranca con cero seguidores, así que crece **respondiendo en hilos
ajenos** (incidentes de agentes, *agent authorization*) más que con posts
propios. El contenido es el que la Capa 3 ya describía: los incidentes públicos
reescritos con qué habría cortado esto y qué no, y el formato de evidencia
verificable. Participar, no anunciar.

### 5. Cada post es un claim

Todo lo que se publique describe lo que el código hace hoy — la misma regla que
ADR-0031 (inconsistencia 3) aplicó al sitio y ADR-0019 a los legales. En un
producto que se vende como evidencia, un tweet que promete de más es tan caro
como una frase falsa en la landing.

## Consequences

- La sección de Consequences de ADR-0031 ("Stealth se mantiene") y la frase
  "cuando se sale de stealth" de la Capa 4 del plan quedan reemplazadas por
  este ADR.
- El permiso para citar a los primeros diez (ADR-0031 §5) se puede usar apenas
  lo den por escrito; ya no espera a una salida de stealth que no va a existir
  como evento.
- Riesgo aceptado: **X como trampa de tiempo.** Postear se siente como trabajo
  aunque no produzca conversaciones. Si a la fecha de corte de ADR-0031
  (2026-11-30) X no aportó ninguna de las 30 conversaciones, se deja de
  invertir tiempo ahí.
- El segmento B pierde su ventaja local (la demo en persona) y queda como el
  más difícil de alcanzar de los tres. Si no produce conversaciones, esa es una
  explicación posible que hay que tener en cuenta en el ADR de ICP, antes de
  concluir que el segmento está mal elegido.
