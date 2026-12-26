'use strict';
/* 用户输入错误与程序故障要分开：前者 400 让页面直接展示原因，后者 500 */
function bad(message) {
  const e = new Error(message);
  e.status = 400;
  return e;
}
module.exports = { bad };
