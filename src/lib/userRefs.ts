// Fields that hold a user's id without a database foreign key (plain String columns). Deleting a user must handle each:
// BLANK_ON_DELETE are set to null (the record stays, the name goes blank); PERSONAL_ON_DELETE rows belong to the user
// alone and are removed. tests/userRefs.test.ts fails when a new user-id field is added to the schema but not listed here.
export const BLANK_ON_DELETE: [model: string, field: string][] = [
  ["Task", "ownerId"], ["Task", "coOwnerId"],
  ["Module", "leadId"], ["TaskDependency", "createdById"], ["Attendance", "markedById"],
  ["LeaveRequest", "recommendedById"], ["LeaveRequest", "decidedById"], ["ResourceRequest", "raisedById"], ["ResourceRequest", "recruiterId"],
  ["Candidate", "recruiterId"], ["Meeting", "createdById"], ["MeetingAction", "ownerId"], ["ServiceAccount", "ownerId"],
  ["AccessRegisterEntry", "userId"], ["Document", "createdById"], ["TicketMessage", "authorId"], ["AmsHours", "userId"],
  ["ChangeRequest", "requestedById"], ["CrApproval", "approverId"], ["ProgramSetting", "updatedById"],
  ["Tag", "createdById"], ["TaskTag", "createdById"], ["DocumentTag", "createdById"],
];
export const PERSONAL_ON_DELETE: [model: string, field: string][] = [
  ["Presence", "userId"], ["MeetingAttendee", "userId"], ["Notification", "userId"], ["VaultKey", "userId"], ["VaultEntry", "userId"],
  ["AskLog", "userId"], ["StickyNote", "userId"], ["GridView", "ownerId"], ["GridViewDefault", "userId"],
];
/** Field names that look like a user id. */
export const USER_REF = /^\w*(userId|ById|ownerId|assigneeId|organizerId|recruiterId|managerId|leadId|approverId|authorId|hostId)$/;
