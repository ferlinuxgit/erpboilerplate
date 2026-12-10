import Link from "next/link";
import type { ReactNode } from "react";

import { BASE_PLAN, PAST_DUE_GRACE_DAYS, TENANT_DELETION_GRACE_DAYS, TRIAL_DAYS, formatEuros } from "@/lib/billing/catalog";
import type { LegalOwner, LegalSlug } from "@/lib/legal/owner";

/* Piezas de texto con el estilo de las páginas públicas. */

function H2({ children }: { children: ReactNode }) {
  return <h2 className="mt-8 font-mono text-xl font-bold leading-tight">{children}</h2>;
}

function P({ children }: { children: ReactNode }) {
  return <p className="mt-3 text-base leading-7">{children}</p>;
}

function UL({ items }: { items: ReactNode[] }) {
  return (
    <ul className="mt-3 list-disc space-y-1.5 pl-6 text-base leading-7">
      {items.map((item, index) => <li key={index}>{item}</li>)}
    </ul>
  );
}

function A({ href, children }: { href: string; children: ReactNode }) {
  const external = href.startsWith("http") || href.startsWith("mailto:");
  return external
    ? <a className="text-link underline underline-offset-2" href={href} rel={href.startsWith("http") ? "noopener noreferrer" : undefined}>{children}</a>
    : <Link className="text-link underline underline-offset-2" href={href}>{children}</Link>;
}

/** Tabla sencilla con bordes del sistema de diseño. */
function Table({ caption, head, rows }: { caption: string; head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full border border-window-dark-shadow bg-card text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-window-panel font-mono text-xs">
          <tr>{head.map((cell) => <th className="px-2 py-1.5 font-bold" key={cell} scope="col">{cell}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-window-shadow">
          {rows.map((row, index) => (
            <tr key={index}>{row.map((cell, cellIndex) => <td className="px-2 py-1.5 align-top" key={cellIndex}>{cell}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* Datos del titular. */

function ownerName(owner: LegalOwner) {
  return owner.name ?? "el titular de Norpie";
}

/** Correo de contacto como enlace, o la vía alternativa si no está configurado. */
function Contact({ owner }: { owner: LegalOwner }) {
  if (owner.email) return <A href={`mailto:${owner.email}`}>{owner.email}</A>;
  return <>la dirección postal indicada en el <A href="/legal/aviso-legal">aviso legal</A></>;
}

function OwnerBlock({ owner }: { owner: LegalOwner }) {
  return (
    <dl className="mt-3 grid gap-x-4 gap-y-1 rounded-surface border border-window-dark-shadow bg-window-surface p-4 text-sm sm:grid-cols-[10rem_1fr]">
      <dt className="font-bold">Titular</dt>
      <dd>{owner.name ?? "—"}</dd>
      <dt className="font-bold">NIF</dt>
      <dd>{owner.nif ?? "—"}</dd>
      <dt className="font-bold">Domicilio</dt>
      <dd>{owner.address ?? "—"}</dd>
      <dt className="font-bold">Correo electrónico</dt>
      <dd>{owner.email ? <A href={`mailto:${owner.email}`}>{owner.email}</A> : "—"}</dd>
      <dt className="font-bold">Nombre comercial</dt>
      <dd>Norpie</dd>
      <dt className="font-bold">Sitio web</dt>
      <dd>norpie.com</dd>
    </dl>
  );
}

/** Proveedores que tratan datos por cuenta de Norpie (subencargados). */
function Subprocessors() {
  return (
    <Table
      caption="Proveedores que tratan datos"
      head={["Proveedor", "Para qué", "Dónde"]}
      rows={[
        ["Hetzner Online GmbH", "Servidores donde se aloja la aplicación, la base de datos, los documentos y el correo saliente", "Alemania y Finlandia (UE)"],
        ["Stripe Payments Europe, Ltd.", "Cobro de las suscripciones y emisión de sus facturas", "Irlanda (UE); transferencias a EE. UU. con cláusulas contractuales tipo y Marco de Privacidad de Datos"],
        ["OpenAI Ireland Ltd.", "Lectura con IA de facturas y tiques, solo cuando usas esa función", "UE y EE. UU. (Marco de Privacidad de Datos UE-EE. UU. y cláusulas tipo); no se usan para entrenar modelos"],
        ["Enable Banking Oy", "Lectura de movimientos bancarios por PSD2 (entidad de información sobre cuentas supervisada en Finlandia), solo si conectas un banco", "Finlandia (UE)"],
        ["GoCardless (Bank Account Data)", "Lectura de movimientos bancarios por PSD2, solo en conexiones creadas con este servicio", "UE"],
        ["Agencia Tributaria", "Envío de registros VERI*FACTU y SII que tú ordenas", "España (cesión por obligación legal, no es un proveedor)"],
      ]}
    />
  );
}

/* Documentos. */

function AvisoLegal({ owner }: { owner: LegalOwner }) {
  return (
    <>
      <H2>1. Quién está detrás de Norpie</H2>
      <P>En cumplimiento del artículo 10 de la Ley 34/2002, de servicios de la sociedad de la información y de comercio electrónico (LSSI-CE), estos son los datos del titular del sitio web norpie.com y del servicio Norpie:</P>
      <OwnerBlock owner={owner} />
      <H2>2. Objeto</H2>
      <P>Norpie es un programa de gestión en la nube (facturación, contabilidad, impuestos y otros módulos) para autónomos, empresas, comercios y negocios de hostelería. Este aviso regula el uso del sitio web. La contratación y el uso de la aplicación se rigen además por los <A href="/legal/terminos">términos del servicio</A>.</P>
      <H2>3. Uso del sitio</H2>
      <P>Quien navega por el sitio se compromete a usarlo conforme a la ley y a no dañar su funcionamiento, intentar acceder a zonas o datos ajenos, ni introducir programas maliciosos.</P>
      <H2>4. Propiedad intelectual e industrial</H2>
      <P>El nombre y el logotipo de Norpie, los textos, el diseño y el software del sitio pertenecen a {ownerName(owner)} o se usan con licencia. No se pueden reproducir, distribuir ni transformar sin permiso, salvo para el uso personal del propio servicio. Las marcas de terceros que aparecen (por ejemplo, de bancos o de integraciones) pertenecen a sus titulares.</P>
      <H2>5. Responsabilidad</H2>
      <P>Hacemos lo posible para que la información del sitio sea exacta y esté al día, pero puede contener errores u omisiones. Los ejemplos de pantallas y cifras de la página principal son ficticios. Los enlaces a sitios de terceros se ofrecen por comodidad y no respondemos de su contenido.</P>
      <H2>6. Protección de datos y cookies</H2>
      <P>Cómo tratamos los datos personales se explica en la <A href="/legal/privacidad">política de privacidad</A>, y qué cookies usamos, en la <A href="/legal/cookies">política de cookies</A>.</P>
      <H2>7. Ley aplicable</H2>
      <P>Este aviso se rige por la ley española. Para cualquier controversia, y salvo que la ley disponga otra cosa en favor de un consumidor, las partes se someten a los juzgados y tribunales de Cartagena (Murcia).</P>
    </>
  );
}

function Terminos({ owner }: { owner: LegalOwner }) {
  return (
    <>
      <P>Estos términos regulan la contratación y el uso de Norpie entre {ownerName(owner)} («Norpie», «nosotros») y la persona o empresa que crea una cuenta («el cliente»). Al crear la cuenta los aceptas. Si contratas en nombre de una empresa, declaras que puedes obligarla.</P>

      <H2>1. El servicio</H2>
      <P>Norpie es un programa de gestión al que se accede por internet: facturación con VERI*FACTU, gastos, contabilidad, impuestos y módulos opcionales (TPV, hostelería, inventario, banca, CRM, fichajes y otros). Va dirigido a profesionales y empresas que lo usan para su actividad económica.</P>
      <P>Mejoramos el servicio de forma continua. Podemos cambiar o retirar funciones siempre que no se reduzca de forma sustancial lo que has contratado; si ocurriera, te avisaremos con antelación y podrás cancelar con reembolso proporcional del periodo no disfrutado.</P>

      <H2>2. Cuenta y espacios de trabajo</H2>
      <UL items={[
        "Debes dar datos ciertos y mantener a salvo tus credenciales. Recomendamos activar la verificación en dos pasos.",
        "Cada espacio de trabajo corresponde a una empresa o actividad. El propietario del espacio decide quién entra y con qué permisos, y responde del uso que hagan las personas que invita, incluida su asesoría.",
        "Puedes conectar asistentes de IA (por ejemplo, Claude o ChatGPT) a tu espacio. Lo que hagan con la autorización que les das se considera hecho por ti.",
      ]} />

      <H2>3. Prueba gratuita, precios y pago</H2>
      <UL items={[
        <>Los espacios nuevos tienen {TRIAL_DAYS} días de prueba con todos los módulos, sin tarjeta. Al terminar, si no has contratado un plan, el espacio pasa a modo de solo lectura: puedes consultar y exportar tus datos, pero no crear ni modificar.</>,
        <>El plan base «{BASE_PLAN.name}» cuesta {formatEuros(BASE_PLAN.yearlyCents)} al año y se paga por adelantado. Los módulos opcionales se pagan mes a mes. Los créditos de lectura de facturas con IA se compran en packs de pago único y no caducan mientras el espacio exista. Los precios vigentes están en <A href="/precios">norpie.com/precios</A>.</>,
        "Los precios no incluyen IVA, que se añade según corresponda. Pagas con tarjeta u otros medios a través de Stripe y recibes la factura en tu correo y en el portal de facturación.",
        "Las suscripciones se renuevan solas al final de cada periodo por el mismo plazo. Si cambiamos un precio, te avisaremos al menos 30 días antes de que se aplique en tu siguiente renovación, y podrás cancelar antes.",
        <>Si un cobro falla, el servicio sigue funcionando {PAST_DUE_GRACE_DAYS} días mientras se reintenta. Pasado ese plazo, el espacio queda en solo lectura hasta que se pague.</>,
      ]} />

      <H2>4. Cancelación y reembolsos</H2>
      <P>Puedes cancelar cuando quieras desde Facturación. La cancelación surte efecto al final del periodo ya pagado y hasta entonces todo sigue funcionando. No se devuelven los periodos ya iniciados, salvo lo previsto en el apartado 1 o cuando la ley lo exija.</P>
      <P>El servicio está pensado para profesionales y empresas, por lo que no se aplica el derecho de desistimiento de los consumidores. Si aun así contratas como consumidor, dispones de 14 días naturales desde la contratación para desistir escribiéndonos a <Contact owner={owner} />; al pedir que el servicio empiece de inmediato, se descontará la parte proporcional del servicio ya prestado.</P>

      <H2>5. Tus datos son tuyos</H2>
      <UL items={[
        "Todo lo que introduces en Norpie (clientes, facturas, asientos, documentos…) es tuyo. Lo tratamos solo para prestarte el servicio, como encargados del tratamiento, en las condiciones del encargo del tratamiento, que forma parte de estos términos.",
        "Puedes exportar tus datos en cualquier momento desde Ajustes, también en modo de solo lectura.",
        <>Si das de baja un espacio, sus datos se conservan {TENANT_DELETION_GRACE_DAYS} días por si te arrepientes y después se borran, salvo lo que debamos guardar por ley. Recuerda que la normativa fiscal y mercantil te obliga a conservar tus libros y facturas: exporta antes lo que necesites.</>,
      ]} />

      <H2>6. Uso aceptable</H2>
      <P>No puedes usar Norpie para actividades ilícitas, emitir facturas falsas o simuladas, enviar correo no solicitado, intentar acceder a datos de otros clientes, sobrecargar el sistema de forma deliberada ni revender el servicio sin acuerdo. Si lo haces, podemos suspender la cuenta; si no es urgente, te avisaremos antes para que lo corrijas.</P>

      <H2>7. Obligaciones fiscales y VERI*FACTU</H2>
      <P>Norpie te ayuda a cumplir: genera los registros VERI*FACTU, calcula modelos y lleva los libros a partir de lo que tú introduces. Pero la responsabilidad de tus obligaciones fiscales, contables y laborales, y de revisar lo que presentas ante las administraciones, es tuya o de tu asesoría. Los registros que ordenas enviar a la Agencia Tributaria se envían en tu nombre.</P>

      <H2>8. Disponibilidad y copias de seguridad</H2>
      <P>Trabajamos para que Norpie esté disponible de forma continua y hacemos copias de seguridad periódicas, pero no garantizamos un servicio sin interrupciones. Avisaremos con antelación de las paradas programadas que afecten al uso normal.</P>

      <H2>9. Responsabilidad</H2>
      <P>Respondemos de los daños causados por incumplir estos términos con dolo o culpa grave. En los demás casos, y en la medida en que la ley lo permita, nuestra responsabilidad total se limita a lo que hayas pagado por el servicio en los doce meses anteriores al hecho, y no cubre el lucro cesante ni los daños indirectos. Nada de esto limita los derechos que la ley reconoce a los consumidores.</P>

      <H2>10. Cambios en estos términos</H2>
      <P>Si cambiamos estos términos de forma relevante te avisaremos por correo o en la aplicación con al menos 30 días de antelación. Si no estás de acuerdo, puedes cancelar antes de que entren en vigor.</P>

      <H2>11. Ley y jurisdicción</H2>
      <P>Estos términos se rigen por la ley española. Las partes se someten a los juzgados y tribunales de Cartagena (Murcia), salvo que la ley dé al consumidor el derecho a litigar en su domicilio. Para cualquier duda, escríbenos a <Contact owner={owner} />.</P>
    </>
  );
}

function Privacidad({ owner }: { owner: LegalOwner }) {
  return (
    <>
      <P>Esta política explica qué datos personales trata Norpie, para qué y qué derechos tienes, conforme al Reglamento (UE) 2016/679 (RGPD) y a la Ley Orgánica 3/2018 (LOPDGDD).</P>

      <H2>1. Responsable</H2>
      <OwnerBlock owner={owner} />
      <P>Atención: los datos que los clientes de Norpie introducen sobre sus propios clientes, proveedores o empleados los trata Norpie por encargo de cada cliente, que es su responsable. Ese tratamiento se rige por el <A href="/legal/encargo-tratamiento">encargo del tratamiento</A>. Si eres cliente de una empresa que usa Norpie, dirígete a ella.</P>

      <H2>2. Qué datos tratamos y para qué</H2>
      <Table
        caption="Tratamientos de datos"
        head={["Finalidad", "Datos", "Base legal", "Plazo"]}
        rows={[
          ["Crear y gestionar tu cuenta y darte el servicio", "Nombre, correo, contraseña cifrada, empresa, rol, registros de acceso y de actividad", "Ejecución del contrato (art. 6.1.b RGPD)", "Mientras tengas cuenta y, después, durante los plazos de prescripción de responsabilidades"],
          ["Cobrar las suscripciones y emitir sus facturas", "Datos de facturación, NIF, país, historial de pagos (los datos de la tarjeta los trata solo Stripe)", "Ejecución del contrato y obligación legal (6.1.b y 6.1.c)", "Seis años para la documentación contable y fiscal (Código de Comercio y Ley General Tributaria)"],
          ["Seguridad: evitar fraudes y accesos indebidos", "Dirección IP, navegador, intentos de acceso", "Interés legítimo en proteger el servicio (6.1.f)", "Hasta 12 meses"],
          ["Avisos del servicio (verificación, facturas, cambios, incidencias)", "Correo electrónico", "Ejecución del contrato (6.1.b)", "Mientras tengas cuenta"],
          ["Atender tus consultas", "Los que nos des al escribirnos", "Tu solicitud y nuestro interés legítimo en responderte (6.1.f)", "Hasta resolverla y el plazo de prescripción"],
        ]}
      />
      <P>No vendemos datos, no los usamos para publicidad de terceros ni para elaborar perfiles con efectos jurídicos. No enviamos comunicaciones comerciales sin tu consentimiento.</P>

      <H2>3. A quién se comunican</H2>
      <P>Solo a los proveedores que necesitamos para prestar el servicio, con contrato de encargo y garantías adecuadas, y a las administraciones cuando lo exige la ley:</P>
      <Subprocessors />

      <H2>4. Tus derechos</H2>
      <P>Puedes pedir el acceso, la rectificación, la supresión, la oposición, la limitación del tratamiento y la portabilidad de tus datos escribiendo a <Contact owner={owner} />. Muchas de estas acciones las puedes hacer tú mismo desde Ajustes: exportar los datos del espacio, dar de baja un espacio o borrar tu usuario.</P>
      <P>Responderemos en un mes como máximo. Si crees que no hemos atendido bien tu petición, puedes reclamar ante la Agencia Española de Protección de Datos (<A href="https://www.aepd.es">aepd.es</A>).</P>

      <H2>5. Seguridad</H2>
      <P>Las comunicaciones van cifradas (HTTPS), las contraseñas se guardan con funciones de resumen robustas, los certificados digitales se cifran, cada espacio está aislado de los demás y se registran las acciones relevantes. Ofrecemos verificación en dos pasos.</P>

      <H2>6. Menores</H2>
      <P>Norpie es un servicio profesional y no está dirigido a menores de 18 años.</P>
    </>
  );
}

function EncargoTratamiento({ owner }: { owner: LegalOwner }) {
  return (
    <>
      <P>Este encargo, conforme al artículo 28 del RGPD, forma parte de los <A href="/legal/terminos">términos del servicio</A> y se acepta al crear la cuenta. El cliente es el responsable del tratamiento de los datos personales que introduce en Norpie y {ownerName(owner)} («el encargado») los trata por su cuenta.</P>

      <H2>1. Objeto, duración y naturaleza</H2>
      <UL items={[
        "Objeto: alojar y tratar los datos necesarios para prestar el servicio contratado (facturación, contabilidad, impuestos, tesorería, TPV, CRM, fichajes y demás módulos que el cliente use).",
        "Duración: la del contrato, más el plazo de baja y borrado descrito en el apartado 7.",
        "Operaciones: recogida, registro, conservación, consulta, modificación, comunicación por orden del cliente (por ejemplo, envíos a la Agencia Tributaria o correos a sus clientes) y supresión.",
        "Interesados: clientes, proveedores, empleados, usuarios y contactos del cliente.",
        "Datos: identificativos y de contacto, NIF, datos económicos, bancarios y de facturación, y, en el módulo de fichajes, datos de jornada laboral. El servicio no está pensado para categorías especiales de datos y el cliente no debe introducirlas.",
      ]} />

      <H2>2. Obligaciones del encargado</H2>
      <UL items={[
        "Tratar los datos solo siguiendo las instrucciones documentadas del cliente, que son estos términos y lo que el cliente hace en la aplicación. Si una instrucción infringe la normativa, lo comunicará.",
        "Garantizar que las personas autorizadas a tratar los datos se han comprometido a la confidencialidad.",
        "Aplicar las medidas de seguridad del artículo 32 RGPD: cifrado en tránsito, aislamiento entre espacios, control de accesos, registro de actividad, copias de seguridad y verificación en dos pasos disponible.",
        "Ayudar al cliente a atender los derechos de los interesados (las herramientas de exportación y borrado están en la aplicación) y a cumplir sus obligaciones de seguridad, evaluación de impacto y consulta previa.",
        "Notificar al cliente sin dilación indebida, y en todo caso en 48 horas, las violaciones de seguridad que afecten a sus datos, con la información disponible.",
        "Poner a disposición del cliente la información necesaria para demostrar el cumplimiento y permitir auditorías razonables, con preaviso y a cargo del cliente.",
      ]} />

      <H2>3. Subencargados</H2>
      <P>El cliente autoriza de forma general la subcontratación de los proveedores siguientes. El encargado les impone las mismas obligaciones de protección de datos y responde de ellos. Avisará de cualquier alta o cambio con al menos 15 días de antelación en esta página y por correo; si el cliente se opone con motivos razonables, podrá cancelar con reembolso proporcional.</P>
      <Subprocessors />

      <H2>4. Transferencias internacionales</H2>
      <P>Los datos se alojan en la Unión Europea. Solo salen de ella cuando el cliente usa funciones que lo requieren (por ejemplo, la lectura de facturas con IA) y siempre con las garantías del capítulo V del RGPD.</P>

      <H2>5. Obligaciones del cliente</H2>
      <P>El cliente garantiza que tiene base legal para tratar los datos que introduce, que ha informado a los interesados y que usará el servicio conforme a la normativa.</P>

      <H2>6. Conservación de registros</H2>
      <P>Los registros de facturación VERI*FACTU son inalterables por exigencia legal: el encargado los conserva mientras el espacio exista para que el cliente cumpla el Reglamento de sistemas informáticos de facturación (Real Decreto 1007/2023).</P>

      <H2>7. Fin del encargo</H2>
      <P>Al terminar el servicio, el cliente puede exportar sus datos. Tras dar de baja el espacio, los datos se conservan {TENANT_DELETION_GRACE_DAYS} días por si se anula la baja y después se suprimen, junto con sus copias de seguridad en el ciclo ordinario de rotación, salvo que una norma obligue al encargado a conservarlos, en cuyo caso se mantendrán bloqueados.</P>

      <H2>8. Contacto</H2>
      <P>Para cualquier cuestión sobre este encargo, escribe a <Contact owner={owner} />.</P>
    </>
  );
}

function Cookies({ owner }: { owner: LegalOwner }) {
  return (
    <>
      <P>Norpie solo usa cookies técnicas, imprescindibles para que el servicio funcione. No usamos cookies de analítica, publicidad ni seguimiento de terceros, por eso no te pedimos consentimiento (artículo 22.2 de la LSSI-CE).</P>
      <H2>Cookies que usamos</H2>
      <Table
        caption="Cookies"
        head={["Cookie", "Para qué", "Duración"]}
        rows={[
          ["Sesión (token de acceso)", "Mantener la sesión iniciada en la aplicación o en el portal del asesor", "La sesión, o 30 días si marcas «Mantener la sesión iniciada»"],
          ["csrf-token", "Proteger los formularios frente a peticiones falsificadas", "La sesión"],
          ["Stripe (__stripe_mid, __stripe_sid)", "Prevención del fraude en la página de pago de Stripe, solo al pagar", "Hasta un año (las gestiona Stripe)"],
        ]}
      />
      <P>Además, el navegador guarda en su almacenamiento local algunas preferencias de la aplicación, como el tema claro u oscuro o los atajos de teclado, y, en el TPV y la hostelería, una copia temporal para seguir trabajando sin conexión. Estos datos no se usan para seguirte y la copia temporal se envía al servidor en cuanto vuelve la conexión.</P>
      <H2>Cómo borrarlas</H2>
      <P>Puedes borrar o bloquear las cookies desde la configuración de tu navegador. Si bloqueas las técnicas, no podrás iniciar sesión. Para cualquier duda, escribe a <Contact owner={owner} />.</P>
    </>
  );
}

export const LEGAL_DOCUMENTS: Record<LegalSlug, (props: { owner: LegalOwner }) => ReactNode> = {
  "aviso-legal": AvisoLegal,
  terminos: Terminos,
  privacidad: Privacidad,
  "encargo-tratamiento": EncargoTratamiento,
  cookies: Cookies,
};
