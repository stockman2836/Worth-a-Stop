// Bounded lexical hints for published ticket data, not venue-specific facts.
// Languages are combined: a page's lang attribute may be missing or mixed.
const either = (...patterns) => new RegExp(patterns.map(pattern => `(?:${pattern.source})`).join('|'), 'iu');
const csSkTicket = /(?<!\p{L})(?:vstupn[ée]\p{L}*|vstupen(?:k\p{L}*|iek|ek)|vstup(?:u|om|em)?)(?!\p{L})/iu;
const csSkEntry = /(?<!\p{L})(?:vstupn[ée]\p{L}*|vstupen(?:k\p{L}*|iek|ek)|vstup\s+(?:do|zdarma|bezplatn\p{L}*))(?!\p{L})/iu;
const csSkBooking = /(?<!\p{L})rezerv(?:[aá]c|ov|uj)\p{L}*/iu;

export const admissionTopic = either(/ticket|admission|entrance|билет|вход|bigliett|billet|eintritt|entradas?/iu, csSkTicket);
export const admissionPurpose = either(/\badmission\b|\bentrance\b|\bentry\s+ticket|входн|вход\s+в|bigliett.*ingresso|billet.*entr[eé]e|eintritt|entradas?/iu, csSkEntry);
export const ticketMerchandise = either(
  /souvenir|merchandise|ticket[ -]*holder|gift[ -]*shop|\b(?:guidebook|postcard|poster|magnet)\b|сувенир|держател|путеводител|открытк|плакат|магнит/iu,
  /(?<!\p{L})(?:suven[íiýy]r\p{L}*|poh(?:ľad|led)nic\p{L}*|(?:obal|puzdro|pouzdro|držiak|držák)(?:\s+na)?\s+vstupen\p{L}*)(?!\p{L})/iu,
);
const ticketTour = either(/guided[ -]*tour|walking[ -]*tour|экскурс|visita guidata|visite guidée|führung|visita guiada/iu,
  /(?<!\p{L})(?:komentovan\p{L}*\s+(?:prehliadk|prohlídk)\p{L}*|prehliadk\p{L}*\s+so\s+sprievodcom|prohlídk\p{L}*\s+s\s+průvodcem)(?!\p{L})/iu);
export const otherTicketPurpose = either(ticketMerchandise, ticketTour);
export const ticketCurrency = /[€$£₽¥]|\b(?:EUR|USD|GBP|RUB|JPY|AED|CHF|CZK|PLN|HUF)\b|руб|евро|(?<!\p{L})Kč(?!\p{L})/iu;
export const freeAdmission = /\b(?:free|gratis|gratuit|kostenlos)\b|бесплатн|(?<!\p{L})(?:zdarma|bezplatn\p{L}*)(?!\p{L})/iu;
export const visitorTopic = either(admissionTopic, /booking|reservation|free to visit|бронир|prenotazion|réserv|reservier/iu, csSkBooking);
export const visitorPrice = either(
  new RegExp(`(?:\\d[\\d.,\\s]*\\s*(?:${ticketCurrency.source})|(?:${ticketCurrency.source})\\s*\\d)`, 'iu'),
  /\bfree (?:(?:general )?admission|entry|tickets?|to visit)\b|(?:admission|entry) (?:is )?free\b|бесплатн|ingresso gratuito|entrée gratuite/iu,
  /(?<!\p{L})(?:zdarma|bezplatn\p{L}*)(?!\p{L})/iu,
);
export const bookingCondition = either(
  /(?:book|reserv|брони|prenot|réserv).{0,65}(?:required|mandatory|recommend|advance|online|обязат|заранее|рекоменду|obbligatori|consigli|nécessaire|obligatoire|erforderlich)|(?:required|mandatory|advance|online).{0,45}(?:book|reserv)/iu,
  new RegExp(`(?:${csSkBooking.source}).{0,65}(?:nutn|povinn|odpor[uú]č|doporuč|vopred|předem|on-?line)|(?:nutn|povinn|odpor[uú]č|doporuč|vopred|předem|on-?line).{0,45}(?:${csSkBooking.source})`, 'iu'),
);
export const ticketLinkLabel = either(
  /^(?:tickets?|buy tickets?(?: online)?|purchase tickets?|book tickets?|book now|buy online|book online|online tickets?|online booking|ticket shop|official tickets?|booking|reservations?|reserve tickets?|купить билеты|купить онлайн|билеты|забронировать билеты|бронирование|acquista biglietti|acquista online|biglietti|prenotazioni|billetterie|réserver|acheter des billets|acheter en ligne|entradas|comprar entradas|eintrittskarten|tickets kaufen)$/iu,
  /^(?:vstupenky(?:\s+(?:on-?line))?|(?:on-?line)\s+vstupenky|(?:kúpiť|koupit|zakúpiť|zakoupit)\s+vstupenk[ayu](?:\s+on-?line)?|rezervácia(?:\s+vstupeniek)?|rezervace(?:\s+vstupenek)?)$/iu,
);
export const visitorLinkLabel = either(
  /^(?:tickets?(?: and prices)?|admission(?: and prices)?|prices?|booking|reservations?|plan your visit|visitor information|билеты(?: и цены)?|цены|правила посещения|бронирование|biglietti|tariffe|prenotazioni|billetterie|tarifs|réservations|eintrittspreise|tickets und preise|entradas|precios)$/iu,
  /^(?:vstupné|cenník|ceník|vstupenky a vstupné|vstupné a (?:otváracie hodiny|otevírací doba)|informácie pre návštevníkov|informace pro návštěvníky)$/iu,
);
