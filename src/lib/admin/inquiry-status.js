// Inquiry statuses (spec M15). Shared by the inquiries API and the 詢問紀錄 screen.
// Flow: 新詢問 → 已聯絡 → 已預約 → 已結案／無後續. Moving forward may skip steps; 已預約 can be corrected back
// to 已聯絡 (e.g. clicked by mistake); a closed inquiry can be reopened as 已聯絡, and 已結案／無後續 can be
// swapped. Nothing goes back to 新詢問.
export const INQUIRY_STATUSES = {
  new: "新詢問",
  contacted: "已聯絡",
  booked: "已預約",
  closed: "已結案",
  no_follow_up: "無後續",
};

export const CLOSED_STATUSES = ["closed", "no_follow_up"];

export const NEXT_STATUSES = {
  new: ["contacted", "booked", "closed", "no_follow_up"],
  contacted: ["booked", "closed", "no_follow_up"],
  booked: ["closed", "no_follow_up", "contacted"],
  closed: ["no_follow_up", "contacted"],
  no_follow_up: ["closed", "contacted"],
};

export const isInquiryStatus = (value) => Object.hasOwn(INQUIRY_STATUSES, value);
export const inquiryStatusLabel = (value) => INQUIRY_STATUSES[value] || value;
export const canMoveTo = (from, to) => (NEXT_STATUSES[from] || []).includes(to);
