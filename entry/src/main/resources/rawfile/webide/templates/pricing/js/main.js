/* 定价页交互：月付/年付切换，仅更新页面文字；示例按钮不会发起网络请求。 */
(function () {
  'use strict';
  var buttons = Array.prototype.slice.call(document.querySelectorAll('.billing-btn'));
  var amounts = Array.prototype.slice.call(document.querySelectorAll('.amount'));

  function applyBilling(mode) {
    buttons.forEach(function (button) {
      var selected = button.getAttribute('data-billing') === mode;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
    amounts.forEach(function (amount) {
      var text = amount.getAttribute('data-' + mode);
      amount.textContent = text || amount.textContent;
    });
    document.body.setAttribute('data-billing', mode);
  }

  buttons.forEach(function (button) {
    button.addEventListener('click', function () {
      applyBilling(button.getAttribute('data-billing') || 'monthly');
    });
  });

  /* 演示模板没有后端：拦截所有 # 链接引起的无意义跳转，保留锚点滚动 */
  document.querySelectorAll('a[href="#"]').forEach(function (link) {
    link.addEventListener('click', function (event) { event.preventDefault(); });
  });
})();
