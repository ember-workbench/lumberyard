import { LinkTo } from '@ember/routing'

<template>
  <header class='host-header'>
    <LinkTo @route='index' id='home'>Host</LinkTo>
    <LinkTo @route='lumberyard' id='open'>Lumberyard</LinkTo>
  </header>
  {{outlet}}
</template>
