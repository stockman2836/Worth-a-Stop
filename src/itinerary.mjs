import { nextDate } from './day-agenda.mjs';
import { eventLocation } from './event-location.mjs';
import { itineraryMemory as memory } from './city-plan-state.mjs';
import { validTerritory } from './territory.mjs';
import { plannedPause, pauseVenue } from './planned-pause.mjs';
import { verification } from './stop-verification.mjs';
import { visitPeriods } from './visit-preferences.mjs';
import { validPlaceReference } from './place-reference.mjs';
import { validVisitorInfo } from './place-knowledge-data.mjs';
import { validOfficialVisitorInfo, ticketDiagnostics } from './official-visitor-data.mjs';

export function itineraryStop(item, type) {
  if (type === 'pause') return { ...plannedPause({ kind: item.pauseKind, start: item.start, end: item.end, duration: item.duration, key: item.pauseKey }, item.location, pauseVenue(item)),
    ...(item.venuePinned === true && pauseVenue(item) && { venuePinned: true }),
    ...(item.completed === true && { completed: true }), ...(verification(item.verification) && { verification: verification(item.verification) }) };
  const title = item.title || item.name;
  const url = new URL(item.url);
  if (!['place', 'event'].includes(type) || typeof title !== 'string' || !title.trim() || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw Error('Invalid stop');
  }
  const start = type === 'event' && Number.isFinite(item.start) && Number.isFinite(new Date(item.start).getTime()) ? item.start : null;
  const end = type === 'event' && Number.isFinite(item.end) && Number.isFinite(new Date(item.end).getTime()) ? item.end : null;
  const location = eventLocation(item.location?.latitude ?? item.latitude, item.location?.longitude ?? item.longitude);
  return { id: JSON.stringify([type, url.href, start]), type, title, url: url.href,
    names: item.names || {}, venue: item.venue || null, start, end, duration: null,
    hours: type === 'place' && typeof item.hours === 'string' ? item.hours : null, ...(location && { location }),
    ...(type === 'place' && item.required === true && { required: true }),
    ...(type === 'place' && ticketDiagnostics(item.ticketDiagnostics, url.href) && { ticketDiagnostics: ticketDiagnostics(item.ticketDiagnostics, url.href) }),
    ...(type === 'place' && /^Q[1-9]\d*$/.test(item.wikidata) && { wikidata: item.wikidata }),
    ...(type === 'place' && validOfficialVisitorInfo(item.officialInfo, url.href) && { officialInfo: {
      source: url.href, website: item.officialInfo.website, state: item.officialInfo.state, checkedAt: item.officialInfo.checkedAt,
      facts: item.officialInfo.facts.map(({ text, context, language, url, place }) => ({ text, ...(context && { context: [...context] }), language, url, ...(place && { place }) })),
      ...(item.officialInfo.ticketOffers?.length && { ticketOffers: item.officialInfo.ticketOffers.map(offer => ({
        place: url.href, name: offer.name, description: offer.description, price: offer.price, currency: offer.currency,
        conditions: offer.conditions.map(({ field, value }) => ({ field, value })), language: offer.language, url: offer.url,
        ...(offer.referral && { referral: { from: offer.referral.from, to: offer.referral.to } }),
      })) }),
      ...(item.officialInfo.ticketTables?.length && { ticketTables: item.officialInfo.ticketTables.map(table => ({
        title: table.title, headers: [...table.headers], rows: table.rows.map(row => [...row]), notes: [...table.notes], language: table.language, url: table.url, ...(table.place && { place: table.place }),
      })) }),
    } }),
    ...(type === 'place' && validPlaceReference(item.reference, item.wikidata) && {
      reference: { url: item.reference.url, wikipediaLanguages: item.reference.wikipediaLanguages, checkedAt: item.reference.checkedAt,
        ...(item.reference.names && { names: { ...item.reference.names } }), ...(item.reference.descriptions && { descriptions: { ...item.reference.descriptions } }) },
    }),
    ...(type === 'place' && validVisitorInfo(item.visitorInfo, url.href) && { visitorInfo: {
      source: url.href, checkedAt: item.visitorInfo.checkedAt, ...(item.visitorInfo.fee && { fee: item.visitorInfo.fee }),
      ...(item.visitorInfo.reservation && { reservation: item.visitorInfo.reservation }),
    } }),
    ...(type === 'place' && visitPeriods.includes(item.visitPreference?.period) && {
      visitPreference: { period: item.visitPreference.period, category: typeof item.visitPreference.category === 'string' ? item.visitPreference.category.slice(0, 60) : '' },
    }),
    ...(item.completed === true && { completed: true }),
    ...(verification(item.verification) && { verification: verification(item.verification) }),
    ...(type === 'place' && validTerritory(item.territory) && { territory: item.territory }) };
}

export function itineraryStore(cityId, storage) {
  function key(day) {
    nextDate(day);
    return `worth-a-stop.itinerary.v1.${cityId}.${day}`;
  }
  function read(day) {
    const id = key(day);
    const pending = memory.get(id);
    if (pending?.unsaved) return { stops: pending.stops, saved: false };
    try {
      const raw = storage?.getItem(id);
      if (!raw) return { stops: [], saved: Boolean(storage) };
      const stops = JSON.parse(raw);
      if (!Array.isArray(stops) || !stops.every(stop =>
        stop.id === itineraryStop(stop, stop.type).id &&
        (stop.duration === null || Number.isInteger(stop.duration) && stop.duration >= 1 && stop.duration <= 1440))) {
        throw Error('Invalid saved itinerary');
      }
      const valid = stops.map(stop => ({ ...itineraryStop(stop, stop.type), duration: stop.duration }));
      memory.set(id, { stops: valid, unsaved: false });
      return { stops: valid, saved: true };
    } catch {
      return { stops: memory.get(id)?.stops || [], saved: false };
    }
  }
  function change(day, edit) {
    const id = key(day);
    const stops = edit(structuredClone(read(day).stops));
    memory.set(id, { stops, unsaved: true });
    try {
      if (!storage) throw Error('Storage unavailable');
      storage.setItem(id, JSON.stringify(stops));
      memory.set(id, { stops, unsaved: false });
      return { stops, saved: true };
    } catch { return { stops, saved: false }; }
  }
  return {
    read,
    refresh(day, proposed, expected) {
      if (!Array.isArray(proposed) || proposed.length !== expected.length) throw Error('Invalid refresh');
      return change(day, current => {
        if (JSON.stringify(current) !== JSON.stringify(expected)) throw Error('Plan changed');
        const stops = current.map((stop, index) => {
          const next = proposed[index];
          if (stop.completed) { if (JSON.stringify(next) !== JSON.stringify(stop)) throw Error('History changed'); return stop; }
          if (next?.url !== stop.url || next.type !== stop.type) throw Error('Source identity changed');
          if (next.verification && !verification(next.verification) || stop.verification && !next.verification ||
              next.hours !== null && (typeof next.hours !== 'string' || next.hours.length > 2000) ||
              stop.type === 'event' && Number.isFinite(stop.start) && !Number.isFinite(next.start)) throw Error('Invalid refreshed data');
          const valid = itineraryStop({ ...stop, hours: next.hours, start: next.start, end: next.end,
            verification: next.verification, visitorInfo: next.visitorInfo, officialInfo: next.officialInfo,
            ...(Object.hasOwn(next, 'ticketDiagnostics') && { ticketDiagnostics: next.ticketDiagnostics }),
            ...(pauseVenue(stop) && { [stop.pauseKind === 'rest' ? 'restVenue' : 'mealVenue']: { ...pauseVenue(stop), hours: next.hours } }) }, stop.type);
          return { ...valid, duration: stop.duration };
        });
        if (new Set(stops.map(stop => stop.id)).size !== stops.length) throw Error('Duplicate refreshed stops');
        return stops;
      });
    },
    replaceAll(day, proposed, expected, { allowEmpty = false, preserveScheduled = false } = {}) {
      if (!Array.isArray(proposed) || !proposed.length && !allowEmpty || proposed.some(stop => stop.completed)) throw Error('Invalid proposed plan');
      const stops = proposed.map(stop => {
        const valid = itineraryStop(stop, stop.type);
        if (stop.id !== valid.id || stop.duration !== null && (!Number.isInteger(stop.duration) || stop.duration < 1 || stop.duration > 1440)) throw Error('Invalid proposed stop');
        return { ...valid, duration: stop.duration };
      });
      if (new Set(stops.map(stop => stop.id)).size !== stops.length) throw Error('Duplicate proposed stops');
      return change(day, current => {
        if (JSON.stringify(current) !== JSON.stringify(expected)) throw Error('Plan changed');
        if (current.some(stop => !stop.completed && stop.required && !stops.some(next => next.id === stop.id && next.required))) throw Error('Required stop missing');
        if (current.some(stop => !stop.completed && stop.venuePinned && !stops.some(next => next.id === stop.id && next.venuePinned))) throw Error('Pinned break missing');
        if (preserveScheduled && current.some(stop => !stop.completed && ['event', 'pause'].includes(stop.type) &&
          !stops.some(next => next.id === stop.id))) throw Error('Scheduled stop missing');
        if (current.some(stop => stop.completed && stops.some(next => next.id === stop.id))) throw Error('Completed stop repeated');
        return [...current.filter(stop => stop.completed), ...stops];
      });
    },
    add(day, stop) {
      return change(day, stops => stops.some(s => s.id === stop.id)
        ? stops.map(existing => existing.id === stop.id ? { ...existing,
          ...(stop.location && { location: stop.location }), ...(stop.territory && { territory: stop.territory }), hours: stop.hours,
          ...(stop.wikidata && { wikidata: stop.wikidata, reference: stop.reference ?? (stop.wikidata === existing.wikidata ? existing.reference : undefined) }),
          ...(stop.visitorInfo && { visitorInfo: stop.visitorInfo }) } : existing)
        : [...stops, stop]);
    },
    remove(day, id) { return change(day, stops => stops.filter(stop => stop.id !== id)); },
    replace(day, id, replacement, expected) {
      return change(day, stops => {
        if (JSON.stringify(stops) !== JSON.stringify(expected)) throw Error('Plan changed');
        const index = stops.findIndex(stop => stop.id === id);
        if (index < 0 || stops[index].type !== 'place' || stops[index].required || replacement.type !== 'place' ||
            stops.some(stop => stop.id === replacement.id)) throw Error('Invalid replacement');
        stops[index] = { ...itineraryStop(replacement, 'place'), duration: stops[index].duration };
        return stops;
      });
    },
    require(day, id, value) {
      if (typeof value !== 'boolean') throw Error('Invalid required flag');
      return change(day, stops => {
        const stop = stops.find(stop => stop.id === id);
        if (!stop || stop.type !== 'place') throw Error('Invalid required stop');
        if (value) stop.required = true;
        else delete stop.required;
        return stops;
      });
    },
    pinVenue(day, id, value) {
      if (typeof value !== 'boolean') throw Error('Invalid venue pin');
      return change(day, stops => {
        const stop = stops.find(stop => stop.id === id);
        if (!stop || stop.type !== 'pause' || !pauseVenue(stop)) throw Error('Invalid venue pin');
        if (value) stop.venuePinned = true; else delete stop.venuePinned;
        return stops;
      });
    },
    complete(day, id, value) {
      if (typeof value !== 'boolean') throw Error('Invalid completed flag');
      return change(day, stops => {
        const stop = stops.find(stop => stop.id === id);
        if (!stop) throw Error('Invalid completed stop');
        if (value) stop.completed = true;
        else delete stop.completed;
        return [...stops.filter(stop => stop.completed), ...stops.filter(stop => !stop.completed)];
      });
    },
    swapAdjacent(day, id, expected) {
      return change(day, stops => {
        if (JSON.stringify(stops) !== JSON.stringify(expected)) throw Error('Plan changed');
        const index = stops.findIndex(stop => stop.id === id);
        if (index < 0 || stops[index].type !== 'place' || stops[index + 1]?.type !== 'place') throw Error('Invalid pair');
        [stops[index], stops[index + 1]] = [stops[index + 1], stops[index]];
        return stops;
      });
    },
    move(day, id, direction) {
      return change(day, stops => {
        const active = stops.map((stop, index) => !stop.completed ? index : -1).filter(index => index >= 0);
        const index = active.findIndex(index => stops[index].id === id), target = index + direction;
        if (index >= 0 && target >= 0 && target < active.length && [-1, 1].includes(direction)) {
          [stops[active[index]], stops[active[target]]] = [stops[active[target]], stops[active[index]]];
        }
        return stops;
      });
    },
    duration(day, id, value) {
      if (value !== null && (!Number.isInteger(value) || value < 1 || value > 1440)) throw Error('Invalid duration');
      return change(day, stops => stops.map(stop => {
        if (stop.id !== id || !['place', 'pause'].includes(stop.type)) return stop;
        if (stop.type === 'pause') return itineraryStop({ ...stop, duration: value }, 'pause');
        return { ...stop, duration: value };
      }));
    },
  };
}
