import {bffHandlers} from "./bff";
import {kagiHandlers} from "./kagi";
import {kanriHandlers} from "./kanri";
import {kirokuHandlers} from "./kiroku";
import {kuraHandlers} from "./kura";
import {nagareHandlers} from "./nagare";

export const handlers = [
  ...bffHandlers,
  ...kagiHandlers,
  ...kanriHandlers,
  ...kuraHandlers,
  ...nagareHandlers,
  ...kirokuHandlers,
];
