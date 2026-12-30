/* 活动页交互：倒计时 + 本地表单校验演示。所有数据仅留在当前页面，不发起任何网络请求。 */
(function () {
  'use strict';
  var target = new Date('2027-04-17T13:30:00+08:00').getTime();
  var ids = { days: 'cdDays', hours: 'cdHours', minutes: 'cdMinutes', seconds: 'cdSeconds' };
  var timer = null;

  function setText(id, value) {
    var node = document.getElementById(id);
    if (node) node.textContent = value;
  }

  function tick() {
    var diff = target - Date.now();
    if (diff <= 0) {
      Object.keys(ids).forEach(function (key) { setText(ids[key], '0'); });
      var box = document.getElementById('countdown');
      if (box) box.setAttribute('aria-label', '活动已开始');
      if (timer) { clearInterval(timer); timer = null; }
      return;
    }
    var seconds = Math.floor(diff / 1000);
    setText(ids.days, String(Math.floor(seconds / 86400)));
    setText(ids.hours, String(Math.floor((seconds % 86400) / 3600)).padStart(2, '0'));
    setText(ids.minutes, String(Math.floor((seconds % 3600) / 60)).padStart(2, '0'));
    setText(ids.seconds, String(seconds % 60).padStart(2, '0'));
  }

  tick();
  timer = setInterval(tick, 1000);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) {
      if (timer) { clearInterval(timer); timer = null; }
    } else if (!timer) {
      tick();
      timer = setInterval(tick, 1000);
    }
  });

  var form = document.getElementById('rsvpForm');
  var message = document.getElementById('formMessage');
  if (form) {
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (message) message.textContent = '';
      var name = form.elements.namedItem('name');
      var email = form.elements.namedItem('email');
      if (!name || !email) return;
      if (!name.value.trim()) {
        if (message) message.textContent = '请先填写怎么称呼你。';
        name.focus();
        return;
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) {
        if (message) message.textContent = '请输入有效的邮箱地址，方便接收活动确认。';
        email.focus();
        return;
      }
      if (message) message.textContent = '已通过本地校验，' + name.value.trim() + '！这是演示模板，尚未接入报名服务，未发送任何数据。';
      form.reset();
    });
  }
})();
