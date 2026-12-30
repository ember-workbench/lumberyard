// Sign-in: GitHub, and in development the dev sign-in of the server (`POST /auth/dev`).
import Component from '@glimmer/component'
import { service } from '@ember/service'
import { Button, Popover } from '@ember-joinery/ember'
import { Form } from '@ember-formwright/ember'
import type SessionService from 'kb/services/session'
import { loginValidator } from 'kb/lib/validators'

export default class SignIn extends Component {
  @service declare session: SessionService

  model = { login: '' }

  signIn = async (model: { login: string }) => {
    await this.session.devSignIn(model.login.trim())
  }

  <template>
    <div class='kb-sign-in' data-test-sign-in>
      <Button @as='a' @size='sm' href={{this.session.signInUrl}} data-test-github-sign-in>
        {{this.session.signInLabel}}
      </Button>
      {{#if this.session.devLogin}}
        <Popover @name='dev-sign-in' as |pop|>
          <Button @variant='ghost' @size='sm' {{pop.trigger}} data-test-dev-sign-in-open>
            Dev sign-in
          </Button>
          <pop.Content @side='bottom' @align='end' @sideOffset={{6}} class='kb-popover'>
            <pop.Title>Dev sign-in</pop.Title>
            <p class='kb-muted'>The server must run with KB_DEV_LOGIN=1.</p>
            <Form
              @model={{this.model}}
              @name='dev-sign-in'
              @validator={{loginValidator}}
              @onSubmit={{this.signIn}}
              as |f|
            >
              <f.Field @for='login' @label='GitHub login' @placeholder='octocat' />
              {{#if this.session.error}}
                <p class='kb-error' role='alert' data-test-sign-in-error>{{this.session.error}}</p>
              {{/if}}
              <f.Submit>Sign in</f.Submit>
            </Form>
          </pop.Content>
        </Popover>
      {{/if}}
    </div>
  </template>
}
