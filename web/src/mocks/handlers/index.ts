import {bffHandlers} from "./bff";
import {kagiHandlers} from "./kagi";
import {kanriHandlers} from "./kanri";
import {kirokuHandlers} from "./kiroku";
import {kuraHandlers} from "./kura";
import {nagareHandlers} from "./nagare";
import {stepUpHandlers} from "./stepUp";

export const handlers = [
  ...bffHandlers,
  ...stepUpHandlers,
  ...kagiHandlers,
  ...kanriHandlers,
  ...kuraHandlers,
  ...nagareHandlers,
  ...kirokuHandlers,
];
