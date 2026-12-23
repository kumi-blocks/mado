import {bffHandlers} from "./bff";
import {extensionHandlers} from "./extensions";
import {kagiHandlers} from "./kagi";
import {kanriHandlers} from "./kanri";
import {kirokuHandlers} from "./kiroku";
import {kuraHandlers} from "./kura";
import {mamoriHandlers} from "./mamori";
import {nagareHandlers} from "./nagare";
import {stepUpHandlers} from "./stepUp";

export const handlers = [
  ...bffHandlers,
  ...stepUpHandlers,
  ...extensionHandlers,
  ...kagiHandlers,
  ...kanriHandlers,
  ...kuraHandlers,
  ...mamoriHandlers,
  ...nagareHandlers,
  ...kirokuHandlers,
];
