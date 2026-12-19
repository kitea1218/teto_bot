// 오류 객체의 요청 헤더, 응답 본문, 토큰 등을 로그에 노출하지 않음
module.exports = function safeError(error) {
    const result = {};
    const status = error?.response?.status ?? error?.status;
    if (Number.isInteger(status)) result.status = status;
    const code = error?.code;
    if (Number.isInteger(code) ||
        (typeof code === "string" && /^[A-Z][A-Z0-9_]{0,39}$/.test(code))) {
        result.code = code;
    }
    return result;
};
