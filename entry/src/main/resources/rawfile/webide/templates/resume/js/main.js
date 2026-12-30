/* 简历模板：打印按钮只是调用浏览器的打印 / 另存为 PDF，不访问网络。 */
(function () {
  'use strict';
  var button = document.getElementById('printBtn');
  if (button) {
    button.addEventListener('click', function () {
      window.print();
    });
  }
})();
