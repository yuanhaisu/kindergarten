(function () {
  'use strict';
  var params = new URLSearchParams(window.location.search);
  var empty = document.getElementById('view-empty');
  var today = document.querySelector('[data-od-id="today-card"]');
  var section = document.querySelector('[data-od-id="task-section"]');
  var note = document.querySelector('.light-note');
  var isEmpty = params.get('state') === 'empty';

  // A4 (#191): the record-task list lives in record.js and only mounts for
  // ?fixture=record; this light page keeps its #41 branches untouched.
  if (isEmpty && empty) {
    empty.hidden = false;
    if (today) today.hidden = true;
    if (section) section.hidden = true;
    if (note) note.hidden = true;
  }

  var back = document.getElementById('back-btn');
  if (back) {
    back.addEventListener('click', function () {
      window.location.href = '../01-home/index.html';
    });
  }
})();
