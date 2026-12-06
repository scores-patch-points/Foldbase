// The calendar grid: FullCalendar (MIT) with month, week and list views, recurring events (rrule plugin), and dragging for the calendars that are the person's own.
import { Calendar } from '@fullcalendar/core';
import dayGrid from '@fullcalendar/daygrid';
import timeGrid from '@fullcalendar/timegrid';
import list from '@fullcalendar/list';
import interaction from '@fullcalendar/interaction';
import rrule from '@fullcalendar/rrule';

/** events: [{ id, title, start, end, allDay, color, editable, rrule?, duration?, extendedProps }]; phone: a list first, the views as buttons under it */
export function mount(el, { events, phone, onSelect, onClick, onMove, onView }) {
  const cal = new Calendar(el, {
    plugins: [dayGrid, timeGrid, list, interaction, rrule], initialView: phone ? 'listWeek' : 'dayGridMonth', height: '100%', nowIndicator: true, firstDay: 0,
    headerToolbar: phone ? { left: 'prev,next', center: 'title', right: 'today' } : { left: 'prev,next today', center: 'title', right: 'dayGridMonth,timeGridWeek,timeGridDay,listWeek' },
    footerToolbar: phone ? { center: 'dayGridMonth,timeGridWeek,timeGridDay,listWeek' } : false,
    buttonText: { today: 'Today', dayGridMonth: 'Month', timeGridWeek: 'Week', timeGridDay: 'Day', listWeek: 'List' },
    selectable: true, selectMirror: true, editable: true, eventStartEditable: true, eventDurationEditable: true, dayMaxEvents: true, navLinks: true, longPressDelay: 400, eventTimeFormat: { hour: 'numeric', minute: '2-digit', meridiem: 'short' },
    events,
    select: (i) => onSelect && onSelect({ start: i.start, end: i.end, allDay: i.allDay }), eventClick: (i) => { i.jsEvent.preventDefault(); onClick && onClick(i.event.id); },
    eventDrop: (i) => onMove && onMove(i.event.id, i.event.start, i.event.end, i.event.allDay, i.revert), eventResize: (i) => onMove && onMove(i.event.id, i.event.start, i.event.end, i.event.allDay, i.revert),
    datesSet: (i) => onView && onView(i.view.type),
  });
  cal.render();
  return { setEvents(list_) { cal.batchRendering(() => { cal.removeAllEventSources(); cal.addEventSource(list_); }); }, setPhone() {}, today: () => cal.today(), goto: (d) => cal.gotoDate(d), view: (v) => cal.changeView(v), size: () => cal.updateSize(), destroy: () => cal.destroy() };
}
